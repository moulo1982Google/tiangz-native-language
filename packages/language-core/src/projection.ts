import type {
  NativeEntityModel,
  NativeFieldModel,
  NativeOperationModel,
  NativeSemanticModel,
  NativeWorkerOperationModel,
} from "./types.js";

/** 二进制 v2 Worker 帧协议版本号。 / Binary v2 Worker frame protocol version. */
export const NATIVE_WORKER_PROTOCOL_VERSION = 2 as const;

export interface NativeWorkerOperationDescriptor {
  readonly workerName: string;
  readonly opName: string;
  readonly methodName: string;
  readonly opId: number;
  readonly protocolVersion: typeof NATIVE_WORKER_PROTOCOL_VERSION;
  readonly params: readonly { readonly name: string; readonly type: string }[];
  readonly returnType: string;
  readonly rustHandlerName: string;
  readonly rustDispatchName: string;
  readonly schemaFingerprint: string;
}

export interface NativeWorkerSchemaDescriptor {
  readonly protocolVersion: typeof NATIVE_WORKER_PROTOCOL_VERSION;
  readonly schemaFingerprint: string;
  readonly operations: readonly NativeWorkerOperationDescriptor[];
}

export interface NativeGeneratedSymbols {
  readonly rust: readonly string[];
  readonly typeScript: readonly string[];
}

export interface NativeProjectedEntityField {
  readonly ownerName: string;
  readonly name: string;
  readonly type: NativeFieldModel["type"];
  readonly readonly: boolean;
  readonly defaultValue?: string;
  readonly memberId?: number;
  readonly storage: NativeFieldModel["storage"];
  readonly transient: boolean;
  readonly fieldId: number;
  readonly rustPath: readonly string[];
  readonly rustFieldConstant: string;
  readonly typeScriptProperty: string;
  readonly typeScriptFieldConstant?: string;
}

export interface NativeEntityApiProjection {
  readonly entityName: string;
  readonly refName: string;
  readonly createArgsName: string;
  readonly fieldTableName: string;
  readonly fileName: string;
  readonly lifecycle: "component" | "handle";
  readonly fields: readonly NativeProjectedEntityField[];
}

export function projectNativeEntityApi(
  model: Pick<NativeSemanticModel, "entities">,
  entity: NativeEntityModel,
): NativeEntityApiProjection {
  const fields = flattenProjectedFields(model.entities, entity).map((field, index) => ({
    ...field,
    fieldId: index + 1,
    rustFieldConstant: `${toNativeScreamingSnakeCase(entity.name)}_FIELD_${toNativeScreamingSnakeCase(field.name)}`,
    typeScriptProperty: `Native${entity.name}Ref.${field.name}`,
    ...(field.ownerName === entity.name
      ? { typeScriptFieldConstant: `Native${entity.name}Field.${toNativePascalCase(field.name)}` }
      : {}),
  }));
  return {
    entityName: entity.name,
    refName: `Native${entity.name}Ref`,
    createArgsName: `Native${entity.name}CreateArgs`,
    fieldTableName: `Native${entity.name}Field`,
    fileName: `Native${entity.name}Ref.ts`,
    lifecycle: entity.component ? "component" : "handle",
    fields,
  };
}

function flattenProjectedFields(
  entities: readonly NativeEntityModel[],
  entity: NativeEntityModel,
  visited = new Set<string>(),
): Array<Omit<NativeProjectedEntityField, "fieldId" | "rustFieldConstant" | "typeScriptProperty" | "typeScriptFieldConstant">> {
  if (visited.has(entity.name)) return [];
  visited.add(entity.name);
  const parent = entity.parent
    ? entities.find((candidate) => candidate.name === entity.parent)
    : undefined;
  const inherited = parent
    ? flattenProjectedFields(entities, parent, visited).map((field) => ({
        ...field,
        rustPath: [toNativeSnakeCase(parent.name), ...field.rustPath],
      }))
    : [];
  return [
    ...inherited,
    ...entity.fields.map((field) => ({
      ownerName: entity.name,
      name: field.name,
      type: field.type,
      readonly: field.readonly,
      ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
      ...(field.memberId !== undefined ? { memberId: field.memberId } : {}),
      storage: field.storage,
      transient: field.transient,
      rustPath: [toNativeSnakeCase(field.name)],
    })),
  ];
}

export function projectNativeEntitySymbols(
  entity: Pick<NativeEntityModel, "name" | "abstract">,
): NativeGeneratedSymbols {
  const snakeName = toNativeSnakeCase(entity.name);
  const rust = [`${entity.name}Data`];
  const typeScript: string[] = [];
  if (!entity.abstract) {
    rust.push(
      `NativeEntityData::${entity.name}`,
      `ENTITY_TYPE_${toNativeScreamingSnakeCase(entity.name)}`,
      `get_${snakeName}_number`,
      `set_${snakeName}_number`,
    );
    typeScript.push(
      `Native${entity.name}Ref`,
      `Native${entity.name}CreateArgs`,
      `Native${entity.name}Field`,
      `Native${entity.name}Ref.ts`,
    );
  }
  return { rust, typeScript };
}

export function projectNativeFieldSymbols(
  entity: Pick<NativeEntityModel, "name" | "abstract">,
  field: Pick<NativeFieldModel, "name">,
): NativeGeneratedSymbols {
  const rust = [`${entity.name}Data.${toNativeSnakeCase(field.name)}`];
  const typeScript: string[] = [];
  if (!entity.abstract) {
    rust.push(`${toNativeScreamingSnakeCase(entity.name)}_FIELD_${toNativeScreamingSnakeCase(field.name)}`);
    typeScript.push(
      `Native${entity.name}Ref.${field.name}`,
      `Native${entity.name}Field.${toNativePascalCase(field.name)}`,
    );
  }
  return { rust, typeScript };
}

export function projectNativeOperationSymbols(
  operation: Pick<NativeOperationModel, "name">,
): NativeGeneratedSymbols {
  const hostMethod = toNativeCamelCase(operation.name);
  return {
    rust: [nativeRustOperationName(operation.name)],
    typeScript: [`NativeOps.${operation.name}`, `NativeHostOpsApi.${hostMethod}`],
  };
}

export function nativeRustOperationName(name: string): string {
  return `op_native_${toNativeSnakeCase(name)}`;
}

export function nativeRustWorkerOperationName(workerName: string, opName: string): string {
  return `worker_${toNativeSnakeCase(workerName)}_${toNativeSnakeCase(opName)}`;
}

export function nativeRustWorkerDispatchName(workerName: string): string {
  return `dispatch_worker_${toNativeSnakeCase(workerName)}`;
}

export function projectNativeWorkerOperationSymbols(
  operation: Pick<NativeWorkerOperationModel, "workerName" | "name">,
): NativeGeneratedSymbols {
  const workerSnake = toNativeSnakeCase(operation.workerName);
  const workerPascal = toNativePascalCase(operation.workerName);
  const opPascal = toNativePascalCase(operation.name);
  const opCamel = toNativeCamelCase(operation.name);
  return {
    rust: [
      nativeRustWorkerOperationName(operation.workerName, operation.name),
      `${workerSnake}::${opPascal}Input`,
      `${workerSnake}::${opPascal}Output`,
      nativeRustWorkerDispatchName(operation.workerName),
    ],
    typeScript: [
      `NativeWorkers.${operation.workerName}.${opCamel}.submit`,
      `NativeWorkers.${operation.workerName}.${opCamel}.call`,
      `${workerPascal}${opPascal}Input`,
      `${workerPascal}${opPascal}Output`,
    ],
  };
}

/** 计算单个异步 Worker 操作的规范描述符与稳定 SHA-256 schema 指纹。 / Computes the canonical descriptor and SHA-256 schema fingerprint for one async worker op. */
export function projectNativeWorkerOperationDescriptor(
  operation: Pick<NativeWorkerOperationModel, "workerName" | "name" | "opId" | "params" | "returnType">,
): NativeWorkerOperationDescriptor {
  const params = operation.params.map((parameter) => ({ name: parameter.name, type: parameter.type }));
  const canonical = JSON.stringify({
    protocolVersion: NATIVE_WORKER_PROTOCOL_VERSION,
    workerName: operation.workerName,
    opName: operation.name,
    opId: operation.opId,
    params,
    returnType: operation.returnType,
  });
  return {
    workerName: operation.workerName,
    opName: operation.name,
    methodName: toNativeCamelCase(operation.name),
    opId: operation.opId,
    protocolVersion: NATIVE_WORKER_PROTOCOL_VERSION,
    params,
    returnType: operation.returnType,
    rustHandlerName: nativeRustWorkerOperationName(operation.workerName, operation.name),
    rustDispatchName: nativeRustWorkerDispatchName(operation.workerName),
    schemaFingerprint: sha256Hex(canonical),
  };
}

/** 汇总整个工作区的异步 Worker 操作描述符与聚合 SHA-256 指纹，供宿主组合生成器锁定与校验。 / Aggregates sorted worker operation descriptors and overall SHA-256 fingerprint for host lock verification. */
export function projectNativeWorkerSchemaDescriptor(
  model: Pick<NativeSemanticModel, "workerOperations">,
): NativeWorkerSchemaDescriptor {
  const operations = [...(model.workerOperations ?? [])]
    .sort((left, right) => left.workerName.localeCompare(right.workerName, "en")
      || left.opId - right.opId
      || left.name.localeCompare(right.name, "en"))
    .map(projectNativeWorkerOperationDescriptor);
  const canonical = JSON.stringify({
    protocolVersion: NATIVE_WORKER_PROTOCOL_VERSION,
    operations: operations.map((operation) => ({
      workerName: operation.workerName,
      opName: operation.opName,
      opId: operation.opId,
      schemaFingerprint: operation.schemaFingerprint,
    })),
  });
  return {
    protocolVersion: NATIVE_WORKER_PROTOCOL_VERSION,
    schemaFingerprint: sha256Hex(canonical),
    operations,
  };
}

export function toNativeSnakeCase(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

export function toNativeScreamingSnakeCase(value: string): string {
  return toNativeSnakeCase(value).toUpperCase();
}

export function toNativePascalCase(value: string): string {
  return value
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export function toNativeCamelCase(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(text: string): string {
  const utf8 = encodeUtf8(text);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x1_0000_0000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function encodeUtf8(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    let code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}
