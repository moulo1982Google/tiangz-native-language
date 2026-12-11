import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  analyzeNativeDocuments,
  analyzeNativeWorkspace,
  assertValidNativeWorkspace,
  formatNativeDocument,
  findNextAvailableTypeId,
  NATIVE_WORKER_PROTOCOL_VERSION,
  nativeRustWorkerDispatchName,
  nativeRustWorkerOperationName,
  NativeLanguageError,
  lexNativeDocument,
  parseNativeDocument,
  projectNativeEntityApi,
  projectNativeEntitySymbols,
  projectNativeFieldSymbols,
  projectNativeOperationSymbols,
  projectNativeWorkerOperationDescriptor,
  projectNativeWorkerOperationSymbols,
  projectNativeWorkerSchemaDescriptor,
} from "../dist/index.js";

const entitySource = `namespace demo;

abstract entity Entity {
  readonly id: u32;
  readonly instanceId: u32;
}

@typeId(1)
@component
entity Unit extends Entity {
  readonly mapId: u32;
  x: f32 = 0;
  inputX: i8 = -1;
}
`;

test("parses and validates the current TiangZ schema model", () => {
  const model = assertValidNativeWorkspace([
    { uri: "demo/Entity.native", text: entitySource },
    {
      uri: "native/NativeOps.native",
      text: `namespace native;
op EntityCreate(entityType: u32, values: f64[]): u32;
op EntityDestroy(handle: u32): void;
op NumericSet(handle: u32, value: i64): i64;
`,
    },
  ]);

  assert.equal(model.entities.length, 2);
  assert.deepEqual(
    model.entities.map(({ name, typeId, component, parent }) => ({ name, typeId, component, parent })),
    [
      { name: "Entity", typeId: undefined, component: false, parent: undefined },
      { name: "Unit", typeId: 1, component: true, parent: "Entity" },
    ],
  );
  assert.deepEqual(model.operations[0].params.map((parameter) => parameter.type), ["u32", "f64[]"]);
  assert.deepEqual(model.operations[2].params.map((parameter) => parameter.type), ["u32", "i64"]);
  assert.equal(model.operations[2].returnType, "i64");
});

test("projects the exact Rust and TypeScript generated symbol names", () => {
  assert.deepEqual(projectNativeEntitySymbols({ name: "Unit", abstract: false }), {
    rust: ["UnitData", "NativeEntityData::Unit", "ENTITY_TYPE_UNIT", "get_unit_number", "set_unit_number"],
    typeScript: ["NativeUnitRef", "NativeUnitCreateArgs", "NativeUnitField", "NativeUnitRef.ts"],
  });
  assert.deepEqual(projectNativeFieldSymbols(
    { name: "Unit", abstract: false },
    { name: "inputChanged" },
  ), {
    rust: ["UnitData.input_changed", "UNIT_FIELD_INPUT_CHANGED"],
    typeScript: ["NativeUnitRef.inputChanged", "NativeUnitField.InputChanged"],
  });
  assert.deepEqual(projectNativeOperationSymbols({ name: "UnitSetMovementInput" }), {
    rust: ["op_native_unit_set_movement_input"],
    typeScript: ["NativeOps.UnitSetMovementInput", "NativeHostOpsApi.unitSetMovementInput"],
  });
  assert.deepEqual(projectNativeEntitySymbols({ name: "Entity", abstract: true }), {
    rust: ["EntityData"],
    typeScript: [],
  });
});

test("projects inherited entity fields and lifecycle from one shared model", () => {
  const model = assertValidNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "Numeric.native",
      text: `namespace demo;
@typeId(2)
entity Numeric extends Entity {
  currentHp: i32 = 100;
}
`,
    },
  ]);
  const unit = model.entities.find((entity) => entity.name === "Unit");
  const numeric = model.entities.find((entity) => entity.name === "Numeric");
  assert.ok(unit);
  assert.ok(numeric);

  const unitApi = projectNativeEntityApi(model, unit);
  assert.equal(unitApi.lifecycle, "component");
  assert.equal(unitApi.fileName, "NativeUnitRef.ts");
  assert.deepEqual(unitApi.fields[0].rustPath, ["entity", "id"]);
  assert.equal(unitApi.fields[0].fieldId, 1);
  assert.equal(unitApi.fields[3].rustFieldConstant, "UNIT_FIELD_X");
  assert.equal(unitApi.fields[3].typeScriptFieldConstant, "NativeUnitField.X");

  const numericApi = projectNativeEntityApi(model, numeric);
  assert.equal(numericApi.lifecycle, "handle");
  assert.equal(numericApi.fields[2].fieldId, 3);
  assert.deepEqual(numericApi.fields[2].rustPath, ["current_hp"]);
  assert.equal(numericApi.fields[2].rustFieldConstant, "NUMERIC_FIELD_CURRENT_HP");
});

test("validates stable member ids for replicated fixed-field entities", () => {
  const model = assertValidNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "Stats.native",
      text: `namespace demo;
@typeId(3)
@replicated
entity Stats extends Entity {
  @memberId(1)
  hp: i32 = 100;
  @memberId(9)
  speed: f32 = 1;
}
`,
    },
  ]);
  const stats = model.entities.find((entity) => entity.name === "Stats");
  assert.ok(stats?.replicated);
  assert.deepEqual(stats.fields.map((field) => field.memberId), [1, 9]);
  assert.deepEqual(projectNativeEntityApi(model, stats).fields.slice(-2).map((field) => field.memberId), [1, 9]);

  const invalid = analyzeNativeWorkspace([{
    uri: "Bad.native",
    text: `namespace demo;
abstract entity Entity { readonly id: u32; readonly instanceId: u32; }
@typeId(4)
entity Bad extends Entity {
  @memberId(1)
  value: i32;
}
`,
  }]);
  assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.code === "native.semantic.member-id-without-replicated"));
});

test("validates and projects hot/cold field storage", () => {
  const model = assertValidNativeWorkspace([{
    uri: "Entity.native",
    text: `namespace demo;
abstract entity Entity { readonly id: u32; readonly instanceId: u32; }
@typeId(7)
entity Unit extends Entity {
  @hot
  x: f32 = 0;
  @cold
  readonly mapId: u32;
}
`,
  }]);
  const unit = model.entities.find((entity) => entity.name === "Unit");
  assert.ok(unit);
  assert.deepEqual(unit.fields.map((field) => field.storage), ["hot", "cold"]);
  assert.deepEqual(projectNativeEntityApi(model, unit).fields.map((field) => field.storage), [
    "default",
    "default",
    "hot",
    "cold",
  ]);

  const invalid = analyzeNativeWorkspace([{
    uri: "Invalid.native",
    text: `namespace demo;
abstract entity Entity { readonly id: u32; readonly instanceId: u32; }
@typeId(8)
entity Invalid extends Entity {
  @hot
  @cold
  value: u32;
}
`,
  }]);
  assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.code === "native.semantic.conflicting-storage"));
});

test("validates versioned persistence and transient runtime fields", () => {
  const model = assertValidNativeWorkspace([{
    uri: "Item.native",
    text: `namespace demo;
abstract entity Entity { readonly id: u32; @transient readonly instanceId: u32; }
@typeId(9)
@persistent(2)
entity Item extends Entity { configId: u32; count: u32 = 1; }
`,
  }]);
  const item = model.entities.find((entity) => entity.name === "Item");
  assert.equal(item?.persistenceVersion, 2);
  assert.equal(model.entities[0].fields[1].transient, true);
  assert.equal(item?.fields[0].transient, false);

  const invalid = analyzeNativeWorkspace([{
    uri: "Invalid.native",
    text: `namespace demo;
@persistent(1)
abstract entity Entity { @transient(1) readonly id: u32; }
`,
  }]);
  const codes = new Set(invalid.diagnostics.map((diagnostic) => diagnostic.code));
  assert.ok(codes.has("native.semantic.abstract-persistent"));
  assert.ok(codes.has("native.semantic.transient-arguments"));
});

test("projects persistence write-mode markers and rejects ambiguous write paths", () => {
  const model = assertValidNativeWorkspace([{
    uri: "Modes.native",
    text: `namespace demo;
abstract entity Entity { readonly id: u32; @transient readonly instanceId: u32; }
@typeId(1)
@persistent(1)
entity Plain extends Entity { value: u32; }
@typeId(2)
@persistent(1)
@queued
entity Position extends Entity { mapId: u32; }
@typeId(3)
@persistent(2)
@transactional
entity Wallet extends Entity { gold: u32; }
`,
  }]);
  const byName = new Map(model.entities.map((entity) => [entity.name, entity]));
  // 普通记录不携带该键，旧版本消费者看到的模型保持不变。 / Ordinary records omit the key so older consumers see an unchanged model.
  assert.equal("persistenceWriteMode" in byName.get("Plain"), false);
  assert.equal(byName.get("Position")?.persistenceWriteMode, "queued");
  assert.equal(byName.get("Wallet")?.persistenceWriteMode, "transactional");
  assert.equal(byName.get("Wallet")?.persistenceVersion, 2);

  const invalid = analyzeNativeWorkspace([{
    uri: "InvalidModes.native",
    text: `namespace demo;
@typeId(4)
@queued
entity Unsaved { value: u32; }
@typeId(5)
@persistent(1)
@queued
@transactional
entity Both { value: u32; }
@typeId(6)
@persistent(1)
@transactional(1)
entity WithArgument { value: u32; }
`,
  }]);
  const byCode = new Map();
  for (const diagnostic of invalid.diagnostics) byCode.set(diagnostic.code, (byCode.get(diagnostic.code) ?? 0) + 1);
  assert.equal(byCode.get("native.semantic.write-mode-requires-persistent"), 1);
  assert.equal(byCode.get("native.semantic.conflicting-write-modes"), 1);
  assert.equal(byCode.get("native.semantic.write-mode-arguments"), 1);
  assert.equal(invalid.model.entities.find((entity) => entity.name === "Both")?.persistenceWriteMode, undefined);
  assert.equal(invalid.model.entities.find((entity) => entity.name === "Unsaved")?.persistenceWriteMode, undefined);
});

test("finds the smallest available typeId and rejects ambiguous workspaces", () => {
  assert.deepEqual(findNextAvailableTypeId([1, 3, undefined]), { status: "available", typeId: 2 });
  assert.deepEqual(findNextAvailableTypeId([1, 2, 2, 4, 4]), {
    status: "duplicate",
    duplicateTypeIds: [2, 4],
  });
  assert.deepEqual(
    findNextAvailableTypeId((function* allTypeIds() {
      for (let typeId = 1; typeId <= 0xffff; typeId += 1) yield typeId;
    })()),
    { status: "exhausted" },
  );
});

test("formats valid documents without changing tokens or comments", () => {
  const source = `namespace   demo ;\n\n@typeId ( 1 ) // entity id\nentity   Unit   extends Entity{\nreadonly id:u32 ;\nvalues : f64 [ ]=0 ; // retained\n}\n`;
  const formatted = formatNativeDocument(source);
  assert.equal(formatted, `namespace demo;\n\n@typeId(1)  // entity id\nentity Unit extends Entity {\n  readonly id: u32;\n  values: f64[] = 0;  // retained\n}\n`);
  assert.equal(formatNativeDocument(formatted), formatted);

  const before = lexNativeDocument(source, "before").tokens.map(({ kind, text }) => ({ kind, text }));
  const after = lexNativeDocument(formatted, "after").tokens.map(({ kind, text }) => ({ kind, text }));
  assert.deepEqual(after, before);
});

test("leaves malformed documents unchanged", () => {
  const malformed = "namespace demo; entity Unit { value: u32 }";
  const unknownCharacter = "namespace demo; # entity Unit {}";
  assert.equal(formatNativeDocument(malformed), malformed);
  assert.equal(formatNativeDocument(unknownCharacter), unknownCharacter);

  const overTokenBudget = "namespace demo; " + "op Ping(): void; ".repeat(20);
  assert.equal(formatNativeDocument(overTokenBudget, { maxTokens: 10 }), overTokenBudget);
});

test("reports syntax diagnostics with source positions and keeps parsing", () => {
  const document = parseNativeDocument(`namespace demo
entity Unit extends Entity {
  x f32 = 0;
  y: f32 = 1;
}
`, "Broken.native");

  assert.ok(document.declarations.length >= 1);
  assert.ok(document.diagnostics.some((diagnostic) => diagnostic.code === "native.parse.namespace-semicolon"));
  const fieldDiagnostic = document.diagnostics.find((diagnostic) => diagnostic.code === "native.parse.field-colon");
  assert.equal(fieldDiagnostic?.range.start.line, 2);
  assert.equal(fieldDiagnostic?.range.start.character, 4);
  assert.match(fieldDiagnostic?.message ?? "", /字段名称后缺少/);
});

test("reports cross-file semantic errors from one validator", () => {
  const analysis = analyzeNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "Broken.native",
      text: `namespace demo;
@typeId(1)
entity Broken extends Missing {
  x: f64 = 0;
}
op Bad(value: f32): f32;
`,
    },
  ]);
  const codes = new Set(analysis.diagnostics.map((diagnostic) => diagnostic.code));
  assert.ok(codes.has("native.semantic.duplicate-type-id"));
  assert.ok(codes.has("native.semantic.unknown-parent"));
  assert.ok(codes.has("native.semantic.entity-base"));
  assert.ok(codes.has("native.semantic.invalid-field-type"));
  assert.ok(codes.has("native.semantic.invalid-parameter-type"));
  assert.ok(codes.has("native.semantic.invalid-return-type"));
  assert.ok(analysis.diagnostics.every((diagnostic) => !/Expected|Unsupported|Unknown|must extend/.test(diagnostic.message)));
  assert.ok(analysis.diagnostics.some((diagnostic) => /找不到父 Entity/.test(diagnostic.message)));
});

test("rejects duplicate inherited fields and malformed annotations", () => {
  const analysis = analyzeNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "Player.native",
      text: `namespace demo;
@typeId(2)
@typeId(3)
@component(1)
entity Player extends Unit {
  x: f32 = 0;
}
`,
    },
  ]);
  const codes = new Set(analysis.diagnostics.map((diagnostic) => diagnostic.code));
  assert.ok(codes.has("native.semantic.duplicate-annotation"));
  assert.ok(codes.has("native.semantic.component-arguments"));
  assert.ok(codes.has("native.semantic.inherited-field"));
});

test("throws one typed error containing all diagnostics", () => {
  assert.throws(
    () => assertValidNativeWorkspace([{ uri: "Empty.native", text: "namespace demo;" }]),
    (error) => {
      assert.ok(error instanceof NativeLanguageError);
      assert.match(error.message, /native\.semantic\.entity-root-required/);
      return true;
    },
  );
});

test("validates cached AST documents without retaining source text", () => {
  const documents = [
    parseNativeDocument(entitySource, "Entity.native"),
    parseNativeDocument("namespace native; op Ping(): void;", "Ops.native"),
  ];
  assert.equal("text" in documents[0], false);
  const analysis = analyzeNativeDocuments(documents);
  assert.equal(analysis.diagnostics.length, 0);
  assert.equal(analysis.model.operations[0].name, "Ping");
});

test("bounds token and diagnostic allocation for hostile input", () => {
  const text = `namespace demo; ${";?".repeat(10_000)}`;
  const lexed = lexNativeDocument(text, "Hostile.native", { maxTokens: 50, maxDiagnostics: 10 });
  assert.ok(lexed.tokens.length <= 51);
  assert.ok(lexed.diagnostics.length <= 10);
  assert.equal(lexed.truncated, true);

  const document = parseNativeDocument(text, "Hostile.native", { maxTokens: 50, maxDiagnostics: 10 });
  assert.ok(document.diagnostics.length <= 11);
  assert.ok(document.diagnostics.some((diagnostic) => diagnostic.code === "native.performance.parser-diagnostic-limit"));
});

test("parses, validates, formats, and projects async binary v2 worker declarations", () => {
  const workerSource = `namespace sim;

worker   simulation {
  @opId ( 7 ) // golden vector
  op score(count:u32,data:bytes):u32 ;
  @opId(8)
  op evaluate(seed: i64, weights: f64[], enabled: bool): f64[];
}
`;
  const formatted = formatNativeDocument(workerSource);
  assert.equal(
    formatted,
    `namespace sim;\n\nworker simulation {\n  @opId(7)  // golden vector\n  op score(count: u32, data: bytes): u32;\n  @opId(8)\n  op evaluate(seed: i64, weights: f64[], enabled: bool): f64[];\n}\n`,
  );
  assert.equal(formatNativeDocument(formatted), formatted);

  const model = assertValidNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    { uri: "SimWorker.native", text: formatted },
    {
      uri: "MoreWorkers.native",
      text: `namespace sim;
worker simulation {
  @opId(9)
  op ping(): void;
}
worker physics {
  @opId(10)
  op score(count: u32): f64;
}
`,
    },
  ]);

  assert.equal(model.workerOperations.length, 4);
  const scoreOp = model.workerOperations.find((op) => op.workerName === "simulation" && op.name === "score");
  assert.ok(scoreOp);
  assert.equal(scoreOp.opId, 7);
  assert.deepEqual(scoreOp.params.map((param) => ({ name: param.name, type: param.type })), [
    { name: "count", type: "u32" },
    { name: "data", type: "bytes" },
  ]);
  assert.equal(scoreOp.returnType, "u32");

  // 校验符号投影与 SHA-256 指纹（与 node:crypto 逐字节比对）。
  // Verify symbol projection and SHA-256 fingerprint against node:crypto.
  assert.equal(nativeRustWorkerOperationName("simulation", "score"), "worker_simulation_score");
  assert.equal(nativeRustWorkerDispatchName("simulation"), "dispatch_worker_simulation");
  assert.deepEqual(projectNativeWorkerOperationSymbols(scoreOp), {
    rust: [
      "worker_simulation_score",
      "simulation::ScoreInput",
      "simulation::ScoreOutput",
      "dispatch_worker_simulation",
    ],
    typeScript: [
      "NativeWorkers.simulation.score.submit",
      "NativeWorkers.simulation.score.call",
      "SimulationScoreInput",
      "SimulationScoreOutput",
    ],
  });

  const opDesc = projectNativeWorkerOperationDescriptor(scoreOp);
  const expectedOpHash = createHash("sha256")
    .update(JSON.stringify({
      protocolVersion: NATIVE_WORKER_PROTOCOL_VERSION,
      workerName: "simulation",
      opName: "score",
      opId: 7,
      params: [{ name: "count", type: "u32" }, { name: "data", type: "bytes" }],
      returnType: "u32",
    }))
    .digest("hex");
  assert.equal(opDesc.schemaFingerprint, expectedOpHash);

  const schemaDesc = projectNativeWorkerSchemaDescriptor(model);
  assert.equal(schemaDesc.protocolVersion, 2);
  assert.equal(schemaDesc.operations.length, 4);
  assert.deepEqual(
    schemaDesc.operations.map((entry) => `${entry.workerName}.${entry.opName}@${entry.opId}`),
    ["physics.score@10", "simulation.score@7", "simulation.evaluate@8", "simulation.ping@9"],
  );
  // 变更参数顺序或 opId 必须改变 schemaFingerprint。
  // Changing parameter order or opId must change schemaFingerprint.
  const reordered = projectNativeWorkerOperationDescriptor({
    ...scoreOp,
    params: [...scoreOp.params].reverse(),
  });
  assert.notEqual(reordered.schemaFingerprint, opDesc.schemaFingerprint);
});

test("rejects invalid worker names, duplicate opId, duplicate worker ops, reserved names, and unsupported types", () => {
  const analysis = analyzeNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "BadWorkers.native",
      text: `namespace bad;
@typeId(1)
worker BadName {
  @opId(1)
  op ok(): void;
}
worker empty_worker {}
worker sim {
  op missingId(): void;
  @opId(0)
  op zeroId(): void;
  @opId(7)
  op first(a: f32, a: void): f32;
  @opId(7)
  op second(): u32;
  @opId(8)
  op First(): u32;
  @opId(9)
  op drain(): void;
  @opId(10)
  @hot
  op extraAnn(cx: u32): u32;
}
`,
    },
  ]);

  const codes = new Set(analysis.diagnostics.map((diagnostic) => diagnostic.code));
  assert.ok(codes.has("native.parse.worker-modifier"));
  assert.ok(codes.has("native.semantic.invalid-worker-name"));
  assert.ok(codes.has("native.semantic.empty-worker"));
  assert.ok(codes.has("native.semantic.op-id-required"));
  assert.ok(codes.has("native.semantic.op-id-range"));
  assert.ok(codes.has("native.semantic.duplicate-op-id"));
  assert.ok(codes.has("native.semantic.duplicate-worker-operation"));
  assert.ok(codes.has("native.semantic.reserved-worker-operation-name"));
  assert.ok(codes.has("native.semantic.unknown-worker-op-annotation"));
  assert.ok(codes.has("native.semantic.invalid-parameter-name"));
  assert.ok(codes.has("native.semantic.duplicate-parameter"));
  assert.ok(codes.has("native.semantic.invalid-worker-parameter-type"));
  assert.ok(codes.has("native.semantic.invalid-worker-return-type"));
  assert.ok(analysis.diagnostics.every((diagnostic) => !/Expected|Unsupported|Unknown|must extend/.test(diagnostic.message)));
});

test("rejects Rust 2024 keywords (gen), projected snake_case keywords, double-underscore names, and cross-worker Pascal collisions", () => {
  const analysis = analyzeNativeWorkspace([
    { uri: "Entity.native", text: entitySource },
    {
      uri: "Collisions.native",
      text: `namespace col;
worker gen {
  @opId(1)
  op run(): void;
}
worker sim_a {
  @opId(2)
  op b_score(Type: u32, Match: i32, Gen: u32, __hidden: u32): u32;
  @opId(3)
  op gen(): void;
  @opId(4)
  op __internal(): void;
  @opId(5)
  op foo_bar(): void;
  @opId(6)
  op foo__bar(): void;
}
worker sim {
  @opId(7)
  op a_b_score(): u32;
}
`,
    },
  ]);

  const byCode = (code) => analysis.diagnostics.filter((diagnostic) => diagnostic.code === code);
  assert.ok(byCode("native.semantic.invalid-worker-name").some((d) => d.message.includes("gen")));
  assert.ok(byCode("native.semantic.reserved-worker-operation-name").some((d) => d.message.includes("gen")));
  assert.ok(byCode("native.semantic.reserved-worker-operation-name").some((d) => d.message.includes("__internal")));
  const badParams = byCode("native.semantic.invalid-parameter-name").map((d) => d.message);
  assert.ok(badParams.some((m) => m.includes("Type")));
  assert.ok(badParams.some((m) => m.includes("Match")));
  assert.ok(badParams.some((m) => m.includes("Gen")));
  assert.ok(badParams.some((m) => m.includes("__hidden")));
  const dups = byCode("native.semantic.duplicate-worker-operation").map((d) => d.message);
  assert.ok(dups.some((m) => m.includes("foo__bar")), `expected same-worker Pascal collision: ${dups.join("; ")}`);
  assert.ok(dups.some((m) => m.includes("SimABScore")), `expected cross-worker Pascal collision: ${dups.join("; ")}`);
  assert.ok(analysis.diagnostics.every((diagnostic) => !/Expected|Unsupported|Unknown|must extend/.test(diagnostic.message)));
});
