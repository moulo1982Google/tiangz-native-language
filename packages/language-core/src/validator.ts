import { parseNativeDocument } from "./parser.js";
import { toNativeCamelCase, toNativePascalCase, toNativeSnakeCase } from "./projection.js";
import type {
  AnnotationNode,
  EntityDeclarationNode,
  FieldDeclarationNode,
  NativeDiagnostic,
  NativeDocument,
  NativeEntityModel,
  NativeFieldModel,
  NativeOperationModel,
  NativePersistenceWriteMode,
  NativeSemanticModel,
  NativeSource,
  NativeWorkerOperationModel,
  NativeWorkspaceAnalysis,
  OperationDeclarationNode,
  SourceRange,
  WorkerDeclarationNode,
  WorkerOperationDeclarationNode,
} from "./types.js";

const ENTITY_FIELD_TYPES = new Set(["u32", "i32", "i8", "f32"]);
const OP_PARAMETER_TYPES = new Set(["u32", "i32", "i64", "i8", "f64", "bool", "bytes", "f64[]"]);
const OP_RETURN_TYPES = new Set(["u32", "i32", "i64", "i8", "f64", "bool", "bytes", "void"]);
const WORKER_OP_PARAMETER_TYPES = new Set(["u32", "i32", "i64", "i8", "f64", "bool", "bytes", "f64[]"]);
const WORKER_OP_RETURN_TYPES = new Set(["u32", "i32", "i64", "i8", "f64", "bool", "bytes", "f64[]", "void"]);
const WORKER_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const RESERVED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]);
const RESERVED_CODEGEN_IDENTIFIERS = new Set([
  ...RESERVED_OBJECT_KEYS,
  // Rust 2024 严格与保留关键字 / Rust 2024 strict & reserved keywords
  "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum",
  "extern", "false", "fn", "for", "gen", "if", "impl", "in", "let", "loop", "match",
  "mod", "move", "mut", "pub", "ref", "return", "self", "Self", "static", "struct",
  "super", "trait", "true", "type", "unsafe", "use", "where", "while",
  "abstract", "become", "box", "do", "final", "macro", "override", "priv", "try",
  "typeof", "unsized", "virtual", "yield",
  // JS/TS 保留关键字 / JS/TS reserved keywords
  "class", "function", "var", "new", "delete", "default", "export", "import", "switch",
  "case", "catch", "finally", "throw", "void", "this", "null", "undefined", "debugger",
  "extends", "instanceof", "with", "arguments", "eval",
]);
const RESERVED_WORKER_OP_NAMES = new Set(["call", "drain", "stats", ...RESERVED_CODEGEN_IDENTIFIERS]);
const MAX_WORKER_OP_ID = 0xffff_ffff;

interface EntityEntry {
  readonly document: NativeDocument;
  readonly node: EntityDeclarationNode;
}

interface OperationEntry {
  readonly document: NativeDocument;
  readonly node: OperationDeclarationNode;
}

interface WorkerEntry {
  readonly document: NativeDocument;
  readonly node: WorkerDeclarationNode;
}

interface WorkerOperationEntry {
  readonly document: NativeDocument;
  readonly worker: WorkerDeclarationNode;
  readonly node: WorkerOperationDeclarationNode;
}

export function analyzeNativeWorkspace(sources: readonly NativeSource[]): NativeWorkspaceAnalysis {
  const documents = sources.map((source) => parseNativeDocument(source.text, source.uri));
  return analyzeNativeDocuments(documents);
}

export function analyzeNativeDocuments(documents: readonly NativeDocument[]): NativeWorkspaceAnalysis {
  const diagnostics: NativeDiagnostic[] = documents.flatMap((document) => [...document.diagnostics]);
  const entities: EntityEntry[] = [];
  const operations: OperationEntry[] = [];
  const workers: WorkerEntry[] = [];
  for (const document of documents) {
    for (const declaration of document.declarations) {
      if (declaration.kind === "entity") entities.push({ document, node: declaration });
      else if (declaration.kind === "operation") operations.push({ document, node: declaration });
      else workers.push({ document, node: declaration });
    }
  }

  const entityByName = validateEntities(entities, diagnostics);
  validateOperations(operations, diagnostics);
  const workerOperations = validateWorkers(workers, diagnostics);
  validateInheritance(entities, entityByName, diagnostics);
  validateEntityRoot(documents, entityByName, diagnostics);

  const model: NativeSemanticModel = {
    entities: entities.map(toEntityModel),
    operations: operations.map(toOperationModel),
    workerOperations: workerOperations.map(toWorkerOperationModel),
  };
  diagnostics.sort(compareDiagnostics);
  return { documents, model, diagnostics };
}

export function assertValidNativeWorkspace(sources: readonly NativeSource[]): NativeSemanticModel {
  const analysis = analyzeNativeWorkspace(sources);
  if (analysis.diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    throw new NativeLanguageError(analysis.diagnostics);
  }
  return analysis.model;
}

export function assertValidNativeDocuments(documents: readonly NativeDocument[]): NativeSemanticModel {
  const analysis = analyzeNativeDocuments(documents);
  if (analysis.diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    throw new NativeLanguageError(analysis.diagnostics);
  }
  return analysis.model;
}

export class NativeLanguageError extends Error {
  public constructor(public readonly diagnostics: readonly NativeDiagnostic[]) {
    super(formatNativeDiagnostics(diagnostics));
    this.name = "NativeLanguageError";
  }
}

export function formatNativeDiagnostics(diagnostics: readonly NativeDiagnostic[]): string {
  return diagnostics
    .map((diagnostic) => {
      const position = diagnostic.range.start;
      return `${diagnostic.uri}:${position.line + 1}:${position.character + 1} ${diagnostic.code}: ${diagnostic.message}`;
    })
    .join("\n");
}

function validateEntities(
  entities: readonly EntityEntry[],
  diagnostics: NativeDiagnostic[],
): Map<string, EntityEntry> {
  const entityByName = new Map<string, EntityEntry>();
  const entityByTypeId = new Map<number, EntityEntry>();
  for (const entry of entities) {
    const { document, node } = entry;
    if (node.name.name) {
      const previous = entityByName.get(node.name.name);
      if (previous) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.duplicate-entity",
          `Entity ${node.name.name} 已在 ${previous.document.uri} 中声明`,
          node.name.range,
        );
      } else {
        entityByName.set(node.name.name, entry);
      }
    }

    validateEntityAnnotations(entry, diagnostics);
    validateEntityFields(entry, diagnostics);
    const typeId = readTypeId(node);
    const hasTypeId = hasAnnotation(node, "typeId");
    if (node.abstract) {
      if (hasTypeId) {
        report(diagnostics, document.uri, "native.semantic.abstract-type-id", "抽象 Entity 不能声明 @typeId", annotationRange(node, "typeId"));
      }
      if (hasAnnotation(node, "component")) {
        report(diagnostics, document.uri, "native.semantic.abstract-component", "抽象 Entity 不能标记为 @component", annotationRange(node, "component"));
      }
    } else if (!hasTypeId) {
      report(diagnostics, document.uri, "native.semantic.type-id-required", `具体 Entity ${node.name.name} 必须声明 @typeId(1..65535)`, node.name.range);
    } else if (typeId !== undefined && typeId >= 1 && typeId <= 0xffff) {
      const previous = entityByTypeId.get(typeId);
      if (previous) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.duplicate-type-id",
          `@typeId(${typeId}) 已被 ${previous.node.name.name} 使用`,
          annotationRange(node, "typeId"),
        );
      } else {
        entityByTypeId.set(typeId, entry);
      }
    }
  }
  return entityByName;
}

function validateEntityAnnotations(entry: EntityEntry, diagnostics: NativeDiagnostic[]): void {
  const seen = new Map<string, AnnotationNode>();
  for (const annotation of entry.node.annotations) {
    const name = annotation.name.name;
    const previous = seen.get(name);
    if (previous) {
      report(diagnostics, entry.document.uri, "native.semantic.duplicate-annotation", `重复的 @${name} 注解`, annotation.range);
    } else {
      seen.set(name, annotation);
    }
    if (name === "typeId") {
      if (annotation.arguments.length !== 1 || !Number.isSafeInteger(annotation.arguments[0]?.value)) {
        report(diagnostics, entry.document.uri, "native.semantic.invalid-type-id", "@typeId 必须且只能包含一个整数参数", annotation.range);
        continue;
      }
      const value = annotation.arguments[0]!.value;
      if (value < 1 || value > 0xffff) {
        report(diagnostics, entry.document.uri, "native.semantic.type-id-range", "@typeId 必须在 1 到 65535 之间", annotation.arguments[0]!.range);
      }
    } else if (name === "component") {
      if (annotation.arguments.length !== 0) {
        report(diagnostics, entry.document.uri, "native.semantic.component-arguments", "@component 不接受参数", annotation.range);
      }
    } else if (name === "replicated") {
      if (annotation.arguments.length !== 0) {
        report(diagnostics, entry.document.uri, "native.semantic.replicated-arguments", "@replicated 不接受参数", annotation.range);
      }
    } else if (name === "persistent") {
      const value = annotation.arguments[0]?.value;
      if (annotation.arguments.length !== 1 || !Number.isSafeInteger(value) || value! < 1 || value! > 0x7fff_ffff) {
        report(diagnostics, entry.document.uri, "native.semantic.invalid-persistence-version", "@persistent 必须且只能包含 1..2147483647 的整数版本号", annotation.range);
      }
      if (entry.node.abstract) {
        report(diagnostics, entry.document.uri, "native.semantic.abstract-persistent", "抽象 Entity 不能声明 @persistent", annotation.range);
      }
    } else if (name === "queued" || name === "transactional") {
      if (annotation.arguments.length !== 0) {
        report(diagnostics, entry.document.uri, "native.semantic.write-mode-arguments", `@${name} 不接受参数`, annotation.range);
      }
    } else if (name) {
      report(diagnostics, entry.document.uri, "native.semantic.unknown-annotation", `未知注解 @${name}`, annotation.name.range);
    }
  }
  // 写法标记限制的是持久化记录，同一记录只能有一种写法，否则排队写可能覆盖版本校验后的新数据。
  // Write-mode markers constrain persisted records; one record gets one write path so blind queued writes cannot overwrite CAS-confirmed data.
  const queued = seen.get("queued");
  const transactional = seen.get("transactional");
  for (const marker of [queued, transactional]) {
    if (marker && !seen.has("persistent")) {
      report(diagnostics, entry.document.uri, "native.semantic.write-mode-requires-persistent", `@${marker.name.name} 必须与 @persistent 一起声明`, marker.range);
    }
  }
  if (queued && transactional) {
    report(diagnostics, entry.document.uri, "native.semantic.conflicting-write-modes", "@queued 与 @transactional 不能同时声明；同一持久化记录只能有一种写法", transactional.range);
  }
}

function validateEntityFields(entry: EntityEntry, diagnostics: NativeDiagnostic[]): void {
  const names = new Set<string>();
  const memberIds = new Set<number>();
  const replicated = hasAnnotation(entry.node, "replicated");
  for (const field of entry.node.fields) {
    if (field.name.name && names.has(field.name.name)) {
      report(diagnostics, entry.document.uri, "native.semantic.duplicate-field", `字段 ${field.name.name} 重复声明`, field.name.range);
    }
    names.add(field.name.name);
    const memberAnnotations = field.annotations.filter((annotation) => annotation.name.name === "memberId");
    const storageAnnotations = field.annotations.filter((annotation) =>
      annotation.name.name === "hot" || annotation.name.name === "cold"
    );
    for (const annotation of field.annotations) {
      if (annotation.name.name !== "memberId" && annotation.name.name !== "hot" && annotation.name.name !== "cold" && annotation.name.name !== "transient") {
        report(diagnostics, entry.document.uri, "native.semantic.unknown-field-annotation", `未知字段注解 @${annotation.name.name}`, annotation.name.range);
      }
    }
    if (memberAnnotations.length > 1) {
      report(diagnostics, entry.document.uri, "native.semantic.duplicate-member-id", `字段 ${field.name.name} 重复声明 @memberId`, memberAnnotations[1]!.range);
    }
    const memberAnnotation = memberAnnotations[0];
    if (memberAnnotation) {
      const memberId = memberAnnotation.arguments[0]?.value;
      if (!replicated) {
        report(diagnostics, entry.document.uri, "native.semantic.member-id-without-replicated", "@memberId 只能用于 @replicated Entity", memberAnnotation.range);
      }
      if (field.readonly) {
        report(diagnostics, entry.document.uri, "native.semantic.readonly-member-id", "readonly 字段不会产生变更，不能声明 @memberId", memberAnnotation.range);
      }
      if (memberAnnotation.arguments.length !== 1 || !Number.isSafeInteger(memberId) || memberId! < 1 || memberId! > 63) {
        report(diagnostics, entry.document.uri, "native.semantic.invalid-member-id", "@memberId 必须且只能包含 1..63 的整数参数", memberAnnotation.range);
      } else if (memberIds.has(memberId!)) {
        report(diagnostics, entry.document.uri, "native.semantic.duplicate-member-id", `@memberId(${memberId}) 在 ${entry.node.name.name} 中重复`, memberAnnotation.range);
      } else {
        memberIds.add(memberId!);
      }
    }
    for (const annotation of storageAnnotations) {
      if (annotation.arguments.length !== 0) {
        report(
          diagnostics,
          entry.document.uri,
          "native.semantic.storage-arguments",
          `@${annotation.name.name} 不接受参数`,
          annotation.range,
        );
      }
    }
    if (storageAnnotations.length > 1) {
      report(
        diagnostics,
        entry.document.uri,
        "native.semantic.conflicting-storage",
        `字段 ${field.name.name} 只能声明一个 @hot 或 @cold`,
        storageAnnotations[1]!.range,
      );
    }
    const transientAnnotations = field.annotations.filter((annotation) => annotation.name.name === "transient");
    if (transientAnnotations.length > 1) {
      report(diagnostics, entry.document.uri, "native.semantic.duplicate-transient", `字段 ${field.name.name} 重复声明 @transient`, transientAnnotations[1]!.range);
    }
    if (transientAnnotations[0]?.arguments.length) {
      report(diagnostics, entry.document.uri, "native.semantic.transient-arguments", "@transient 不接受参数", transientAnnotations[0].range);
    }
    if (!ENTITY_FIELD_TYPES.has(field.type.name)) {
      report(diagnostics, entry.document.uri, "native.semantic.invalid-field-type", `不支持的 Entity 字段类型 ${field.type.name}`, field.type.range);
      continue;
    }
    if (field.defaultValue) validateDefaultValue(entry.document.uri, field, diagnostics);
  }
}

function validateDefaultValue(uri: string, field: FieldDeclarationNode, diagnostics: NativeDiagnostic[]): void {
  const literal = field.defaultValue!;
  const value = literal.value;
  if (!Number.isFinite(value)) {
    report(diagnostics, uri, "native.semantic.non-finite-default", `字段 ${field.name.name} 的默认值必须是有限数值`, literal.range);
    return;
  }
  if (field.type.name === "f32") {
    if (Math.abs(value) > 3.4028234663852886e38) {
      report(diagnostics, uri, "native.semantic.f32-range", `字段 ${field.name.name} 的默认值超出 f32 范围`, literal.range);
    }
    return;
  }
  if (!Number.isInteger(value)) {
    report(diagnostics, uri, "native.semantic.integer-default", `字段 ${field.name.name} 的默认值必须是整数`, literal.range);
    return;
  }
  const ranges: Readonly<Record<string, readonly [number, number]>> = {
    u32: [0, 0xffff_ffff],
    i32: [-0x8000_0000, 0x7fff_ffff],
    i8: [-128, 127],
  };
  const range = ranges[field.type.name];
  if (range && (value < range[0] || value > range[1])) {
    report(diagnostics, uri, "native.semantic.integer-range", `字段 ${field.name.name} 的默认值超出 ${field.type.name} 范围`, literal.range);
  }
}

function validateOperations(operations: readonly OperationEntry[], diagnostics: NativeDiagnostic[]): void {
  const byName = new Map<string, OperationEntry>();
  for (const entry of operations) {
    const { document, node } = entry;
    if (node.name.name) {
      const previous = byName.get(node.name.name);
      if (previous) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.duplicate-operation",
          `Native op ${node.name.name} 已在 ${previous.document.uri} 中声明`,
          node.name.range,
        );
      } else {
        byName.set(node.name.name, entry);
      }
    }
    const parameterNames = new Set<string>();
    for (const parameter of node.parameters) {
      if (parameter.name.name && parameterNames.has(parameter.name.name)) {
        report(diagnostics, document.uri, "native.semantic.duplicate-parameter", `参数 ${parameter.name.name} 重复声明`, parameter.name.range);
      }
      parameterNames.add(parameter.name.name);
      if (!OP_PARAMETER_TYPES.has(parameter.type.name)) {
        report(diagnostics, document.uri, "native.semantic.invalid-parameter-type", `Native op 不支持参数类型 ${parameter.type.name}`, parameter.type.range);
      }
    }
    if (!OP_RETURN_TYPES.has(node.returnType.name)) {
      report(diagnostics, document.uri, "native.semantic.invalid-return-type", `Native op 不支持返回类型 ${node.returnType.name}`, node.returnType.range);
    }
  }
}

function validateWorkers(
  workers: readonly WorkerEntry[],
  diagnostics: NativeDiagnostic[],
): WorkerOperationEntry[] {
  const entries: WorkerOperationEntry[] = [];
  const workerNameByPascal = new Map<string, WorkerEntry>();
  const opByWorkerKey = new Map<string, WorkerOperationEntry>();
  const opByTopLevelTsPrefix = new Map<string, WorkerOperationEntry>();
  const opById = new Map<number, WorkerOperationEntry>();

  for (const workerEntry of workers) {
    const { document, node: worker } = workerEntry;
    const workerName = worker.name.name;
    const workerSnake = toNativeSnakeCase(workerName);
    const workerPascal = toNativePascalCase(workerName);
    if (
      workerName && (
        !WORKER_NAME_PATTERN.test(workerName)
        || workerName.startsWith("__")
        || RESERVED_CODEGEN_IDENTIFIERS.has(workerName)
        || RESERVED_CODEGEN_IDENTIFIERS.has(workerSnake)
        || RESERVED_CODEGEN_IDENTIFIERS.has(workerPascal)
      )
    ) {
      report(
        diagnostics,
        document.uri,
        "native.semantic.invalid-worker-name",
        `Worker 名称 ${workerName} 必须为小写字母开头的标识符（1..64 位小写字母、数字或下划线）且不能使用保留名`,
        worker.name.range,
      );
    } else if (workerName) {
      const existingWorker = workerNameByPascal.get(workerPascal);
      if (existingWorker && existingWorker.node.name.name !== workerName) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.invalid-worker-name",
          `Worker 名称 ${workerName} 与 ${existingWorker.node.name.name} 的类型投影 ${workerPascal} 冲突`,
          worker.name.range,
        );
      } else if (!existingWorker) {
        workerNameByPascal.set(workerPascal, workerEntry);
      }
    }
    if (worker.operations.length === 0) {
      report(
        diagnostics,
        document.uri,
        "native.semantic.empty-worker",
        `Worker ${workerName || "(未命名)"} 至少需要声明一个异步 op`,
        worker.range,
      );
    }
    for (const op of worker.operations) {
      const entry: WorkerOperationEntry = { document, worker, node: op };
      entries.push(entry);

      // 校验 @opId 注解与模块内唯一操作号。 / Validate @opId annotation and module-wide opId uniqueness.
      const seenAnnotations = new Set<string>();
      for (const annotation of op.annotations) {
        const annName = annotation.name.name;
        if (seenAnnotations.has(annName)) {
          report(diagnostics, document.uri, "native.semantic.duplicate-annotation", `重复的 @${annName} 注解`, annotation.range);
        } else {
          seenAnnotations.add(annName);
        }
        if (annName === "opId") {
          const value = annotation.arguments[0]?.value;
          if (annotation.arguments.length !== 1 || !Number.isSafeInteger(value)) {
            report(diagnostics, document.uri, "native.semantic.invalid-op-id", "@opId 必须且只能包含一个整数参数", annotation.range);
          } else if (value! < 1 || value! > MAX_WORKER_OP_ID) {
            report(diagnostics, document.uri, "native.semantic.op-id-range", "@opId 必须在 1 到 4294967295 之间", annotation.arguments[0]!.range);
          }
        } else if (annName) {
          report(diagnostics, document.uri, "native.semantic.unknown-worker-op-annotation", `Worker op 不支持注解 @${annName}`, annotation.name.range);
        }
      }

      const opIdAnnotation = op.annotations.find((candidate) => candidate.name.name === "opId");
      if (!opIdAnnotation) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.op-id-required",
          `Worker op ${workerName}.${op.name.name} 必须声明 @opId(1..4294967295)`,
          op.name.range,
        );
      } else {
        const opId = readWorkerOpId(op);
        if (opId !== undefined && opId >= 1 && opId <= MAX_WORKER_OP_ID) {
          const previous = opById.get(opId);
          if (previous) {
            report(
              diagnostics,
              document.uri,
              "native.semantic.duplicate-op-id",
              `@opId(${opId}) 已被 ${previous.worker.name.name}.${previous.node.name.name} 使用`,
              opIdAnnotation.range,
            );
          } else {
            opById.set(opId, entry);
          }
        }
      }

      const opName = op.name.name;
      if (opName) {
        const camelName = toNativeCamelCase(opName);
        const snakeName = toNativeSnakeCase(opName);
        const pascalName = toNativePascalCase(opName);
        if (
          opName.startsWith("__")
          || RESERVED_WORKER_OP_NAMES.has(opName)
          || RESERVED_WORKER_OP_NAMES.has(camelName)
          || RESERVED_WORKER_OP_NAMES.has(snakeName)
          || RESERVED_WORKER_OP_NAMES.has(pascalName)
        ) {
          report(
            diagnostics,
            document.uri,
            "native.semantic.reserved-worker-operation-name",
            `Worker op 名称 ${opName} 与保留关键字或宿主保留方法冲突`,
            op.name.range,
          );
        }
        const keys = new Set([
          `${workerName}::raw::${opName}`,
          `${workerName}::camel::${camelName}`,
          `${workerName}::snake::${snakeName}`,
          `${workerName}::pascal::${pascalName}`,
        ]);
        let duplicate: WorkerOperationEntry | undefined;
        for (const key of keys) {
          const prev = opByWorkerKey.get(key);
          if (prev) {
            duplicate = prev;
            break;
          }
        }
        const topLevelTsPrefix = `${workerPascal}${pascalName}`;
        const prevTopLevel = opByTopLevelTsPrefix.get(topLevelTsPrefix);
        if (duplicate) {
          report(
            diagnostics,
            document.uri,
            "native.semantic.duplicate-worker-operation",
            `Worker op ${workerName}.${opName} 与 ${duplicate.worker.name.name}.${duplicate.node.name.name}（${duplicate.document.uri}）重名或投影冲突`,
            op.name.range,
          );
        } else if (prevTopLevel) {
          report(
            diagnostics,
            document.uri,
            "native.semantic.duplicate-worker-operation",
            `Worker op ${workerName}.${opName} 与 ${prevTopLevel.worker.name.name}.${prevTopLevel.node.name.name}（${prevTopLevel.document.uri}）的顶层生成符号 ${topLevelTsPrefix} 冲突`,
            op.name.range,
          );
        } else {
          for (const key of keys) opByWorkerKey.set(key, entry);
          opByTopLevelTsPrefix.set(topLevelTsPrefix, entry);
        }
      }

      const paramNames = new Set<string>();
      const paramSnakes = new Set<string>();
      for (const parameter of op.parameters) {
        const paramName = parameter.name.name;
        const paramSnake = toNativeSnakeCase(paramName);
        if (
          paramName && (
            paramName.startsWith("__")
            || RESERVED_CODEGEN_IDENTIFIERS.has(paramName)
            || RESERVED_CODEGEN_IDENTIFIERS.has(paramSnake)
            || paramName === "cx"
            || paramSnake === "cx"
          )
        ) {
          report(
            diagnostics,
            document.uri,
            "native.semantic.invalid-parameter-name",
            `参数名 ${paramName}（或其 Rust 字段投影 ${paramSnake}）为保留标识，不能用于 Worker op`,
            parameter.name.range,
          );
        }
        if (paramName && (paramNames.has(paramName) || paramSnakes.has(paramSnake))) {
          report(diagnostics, document.uri, "native.semantic.duplicate-parameter", `参数 ${paramName} 重复声明或命名投影冲突`, parameter.name.range);
        }
        paramNames.add(paramName);
        paramSnakes.add(paramSnake);
        if (!WORKER_OP_PARAMETER_TYPES.has(parameter.type.name)) {
          report(
            diagnostics,
            document.uri,
            "native.semantic.invalid-worker-parameter-type",
            `Worker op 不支持参数类型 ${parameter.type.name}`,
            parameter.type.range,
          );
        }
      }
      if (!WORKER_OP_RETURN_TYPES.has(op.returnType.name)) {
        report(
          diagnostics,
          document.uri,
          "native.semantic.invalid-worker-return-type",
          `Worker op 不支持返回类型 ${op.returnType.name}`,
          op.returnType.range,
        );
      }
    }
  }
  return entries;
}

function validateInheritance(
  entities: readonly EntityEntry[],
  entityByName: ReadonlyMap<string, EntityEntry>,
  diagnostics: NativeDiagnostic[],
): void {
  const states = new Map<string, "visiting" | "visited">();
  const visit = (entry: EntityEntry): void => {
    const name = entry.node.name.name;
    if (!name || states.get(name) === "visited") return;
    if (states.get(name) === "visiting") return;
    states.set(name, "visiting");
    const parentName = entry.node.parent?.name;
    if (parentName) {
      const parent = entityByName.get(parentName);
      if (!parent) {
        report(diagnostics, entry.document.uri, "native.semantic.unknown-parent", `找不到父 Entity ${parentName}`, entry.node.parent!.range);
      } else if (states.get(parentName) === "visiting") {
        report(diagnostics, entry.document.uri, "native.semantic.inheritance-cycle", `继承链在 ${parentName} 处形成循环`, entry.node.parent!.range);
      } else {
        visit(parent);
      }
    }
    states.set(name, "visited");
  };
  for (const entity of entities) visit(entity);

  for (const entry of entities) {
    if (!entry.node.abstract && entry.node.name.name !== "Entity" && !inheritsFrom(entry, "Entity", entityByName)) {
      report(diagnostics, entry.document.uri, "native.semantic.entity-base", `具体 Entity ${entry.node.name.name} 必须继承 Entity`, entry.node.name.range);
    }
    validateInheritedFields(entry, entityByName, diagnostics);
  }
}

function validateInheritedFields(
  entry: EntityEntry,
  entityByName: ReadonlyMap<string, EntityEntry>,
  diagnostics: NativeDiagnostic[],
): void {
  const ancestors: EntityEntry[] = [];
  const visited = new Set<string>();
  let parentName = entry.node.parent?.name;
  while (parentName && !visited.has(parentName)) {
    visited.add(parentName);
    const parent = entityByName.get(parentName);
    if (!parent) break;
    ancestors.unshift(parent);
    parentName = parent.node.parent?.name;
  }
  const names = new Set<string>();
  for (const ancestor of ancestors) {
    for (const field of ancestor.node.fields) names.add(field.name.name);
  }
  for (const field of entry.node.fields) {
    if (names.has(field.name.name)) {
      report(diagnostics, entry.document.uri, "native.semantic.inherited-field", `字段 ${field.name.name} 与继承字段重名`, field.name.range);
    }
    names.add(field.name.name);
  }
}

function validateEntityRoot(
  documents: readonly NativeDocument[],
  entityByName: ReadonlyMap<string, EntityEntry>,
  diagnostics: NativeDiagnostic[],
): void {
  const root = entityByName.get("Entity");
  if (!root) {
    const document = documents[0];
    if (document) report(diagnostics, document.uri, "native.semantic.entity-root-required", "Native schema 必须包含抽象根实体 Entity", firstRange(document));
    return;
  }
  if (!root.node.abstract) {
    report(diagnostics, root.document.uri, "native.semantic.entity-root-abstract", "根实体 Entity 必须声明为 abstract", root.node.name.range);
  }
  for (const requiredName of ["id", "instanceId"]) {
    const field = root.node.fields.find((candidate) => candidate.name.name === requiredName);
    if (!field || field.type.name !== "u32" || !field.readonly) {
      report(diagnostics, root.document.uri, "native.semantic.entity-root-field", `Entity.${requiredName} 必须是 readonly u32`, field?.range ?? root.node.range);
    }
  }
}

function inheritsFrom(
  entry: EntityEntry,
  ancestorName: string,
  entityByName: ReadonlyMap<string, EntityEntry>,
): boolean {
  const visited = new Set<string>();
  let currentName = entry.node.parent?.name;
  while (currentName && !visited.has(currentName)) {
    if (currentName === ancestorName) return true;
    visited.add(currentName);
    currentName = entityByName.get(currentName)?.node.parent?.name;
  }
  return false;
}

function toEntityModel(entry: EntityEntry): NativeEntityModel {
  const namespace = entry.document.namespace?.name.name ?? "";
  const typeId = readTypeId(entry.node);
  const persistenceVersion = readPersistenceVersion(entry.node);
  const persistenceWriteMode = readPersistenceWriteMode(entry.node);
  return {
    namespace,
    sourceFile: entry.document.uri,
    ...(typeId !== undefined ? { typeId } : {}),
    component: hasAnnotation(entry.node, "component"),
    replicated: hasAnnotation(entry.node, "replicated"),
    ...(persistenceVersion !== undefined ? { persistenceVersion } : {}),
    ...(persistenceVersion !== undefined && persistenceWriteMode !== undefined ? { persistenceWriteMode } : {}),
    abstract: entry.node.abstract,
    name: entry.node.name.name,
    ...(entry.node.parent ? { parent: entry.node.parent.name } : {}),
    fields: entry.node.fields.map((field) => {
      const memberId = readMemberId(field);
      const storage = readFieldStorage(field);
      return {
        ...(memberId !== undefined ? { memberId } : {}),
        storage,
        transient: field.annotations.some((annotation) => annotation.name.name === "transient"),
        readonly: field.readonly,
        name: field.name.name,
        type: field.type.name,
        ...(field.defaultValue ? { defaultValue: field.defaultValue.raw } : {}),
        range: field.range,
      };
    }),
    range: entry.node.range,
  };
}

function readMemberId(field: FieldDeclarationNode): number | undefined {
  const value = field.annotations.find((annotation) => annotation.name.name === "memberId")?.arguments[0]?.value;
  return Number.isSafeInteger(value) ? value : undefined;
}

function readPersistenceVersion(node: EntityDeclarationNode): number | undefined {
  const value = node.annotations.find((annotation) => annotation.name.name === "persistent")?.arguments[0]?.value;
  return Number.isSafeInteger(value) ? value : undefined;
}

function readPersistenceWriteMode(node: EntityDeclarationNode): NativePersistenceWriteMode | undefined {
  const queued = hasAnnotation(node, "queued");
  const transactional = hasAnnotation(node, "transactional");
  // 冲突已由校验报告；模型只在唯一选择时携带写法，避免生成器猜测。
  // Conflicts are reported by validation; the model carries a mode only when it is unambiguous.
  if (queued === transactional) return undefined;
  return queued ? "queued" : "transactional";
}

function readFieldStorage(field: FieldDeclarationNode): NativeFieldModel["storage"] {
  if (field.annotations.some((annotation) => annotation.name.name === "hot")) return "hot";
  if (field.annotations.some((annotation) => annotation.name.name === "cold")) return "cold";
  return "default";
}

function toOperationModel(entry: OperationEntry): NativeOperationModel {
  return {
    namespace: entry.document.namespace?.name.name ?? "",
    sourceFile: entry.document.uri,
    name: entry.node.name.name,
    params: entry.node.parameters.map((parameter) => ({
      name: parameter.name.name,
      type: parameter.type.name,
      range: parameter.range,
    })),
    returnType: entry.node.returnType.name,
    range: entry.node.range,
  };
}

function toWorkerOperationModel(entry: WorkerOperationEntry): NativeWorkerOperationModel {
  const opId = readWorkerOpId(entry.node);
  return {
    namespace: entry.document.namespace?.name.name ?? "",
    sourceFile: entry.document.uri,
    workerName: entry.worker.name.name,
    name: entry.node.name.name,
    opId: opId !== undefined && opId >= 1 && opId <= MAX_WORKER_OP_ID ? opId : 0,
    params: entry.node.parameters.map((parameter) => ({
      name: parameter.name.name,
      type: parameter.type.name,
      range: parameter.range,
    })),
    returnType: entry.node.returnType.name,
    range: entry.node.range,
  };
}

function readWorkerOpId(node: WorkerOperationDeclarationNode): number | undefined {
  const annotation = node.annotations.find((candidate) => candidate.name.name === "opId");
  const value = annotation?.arguments[0]?.value;
  return Number.isSafeInteger(value) ? value : undefined;
}

function hasAnnotation(node: EntityDeclarationNode, name: string): boolean {
  return node.annotations.some((annotation) => annotation.name.name === name);
}

function annotationRange(node: EntityDeclarationNode, name: string): SourceRange {
  return node.annotations.find((annotation) => annotation.name.name === name)?.range ?? node.name.range;
}

function readTypeId(node: EntityDeclarationNode): number | undefined {
  const annotation = node.annotations.find((candidate) => candidate.name.name === "typeId");
  const value = annotation?.arguments[0]?.value;
  return Number.isSafeInteger(value) ? value : undefined;
}

function firstRange(document: NativeDocument): SourceRange {
  return document.namespace?.range ?? document.declarations[0]?.range ?? {
    start: { offset: 0, line: 0, character: 0 },
    end: { offset: 0, line: 0, character: 0 },
  };
}

function report(
  diagnostics: NativeDiagnostic[],
  uri: string,
  code: string,
  message: string,
  range: SourceRange,
): void {
  diagnostics.push({ uri, code, severity: "error", message, range });
}

function compareDiagnostics(left: NativeDiagnostic, right: NativeDiagnostic): number {
  return left.uri.localeCompare(right.uri, "en")
    || left.range.start.offset - right.range.start.offset
    || left.code.localeCompare(right.code, "en");
}
