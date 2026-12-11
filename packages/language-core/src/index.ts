export { lexNativeDocument, type LexResult, type Token, type TokenKind } from "./lexer.js";
export { formatNativeDocument } from "./formatter.js";
export { parseNativeDocument } from "./parser.js";
export {
  NATIVE_WORKER_PROTOCOL_VERSION,
  nativeRustOperationName,
  nativeRustWorkerDispatchName,
  nativeRustWorkerOperationName,
  projectNativeEntityApi,
  projectNativeEntitySymbols,
  projectNativeFieldSymbols,
  projectNativeOperationSymbols,
  projectNativeWorkerOperationDescriptor,
  projectNativeWorkerOperationSymbols,
  projectNativeWorkerSchemaDescriptor,
  toNativeCamelCase,
  toNativePascalCase,
  toNativeScreamingSnakeCase,
  toNativeSnakeCase,
  type NativeGeneratedSymbols,
  type NativeEntityApiProjection,
  type NativeProjectedEntityField,
  type NativeWorkerOperationDescriptor,
  type NativeWorkerSchemaDescriptor,
} from "./projection.js";
export {
  findNextAvailableTypeId,
  MAX_NATIVE_TYPE_ID,
  MIN_NATIVE_TYPE_ID,
  type NextTypeIdResult,
} from "./typeId.js";
export {
  analyzeNativeDocuments,
  analyzeNativeWorkspace,
  assertValidNativeDocuments,
  assertValidNativeWorkspace,
  formatNativeDiagnostics,
  NativeLanguageError,
} from "./validator.js";
export type {
  AnnotationNode,
  DeclarationNode,
  DiagnosticSeverity,
  EntityDeclarationNode,
  FieldDeclarationNode,
  IdentifierNode,
  NamespaceNode,
  NativeDiagnostic,
  NativeDocument,
  NativeEntityModel,
  NativeFieldModel,
  NativeOperationModel,
  NativeOperationParameterModel,
  NativePersistenceWriteMode,
  NativeSemanticModel,
  NativeSource,
  NativeWorkerOperationModel,
  NativeWorkspaceAnalysis,
  NumberLiteralNode,
  OperationDeclarationNode,
  ParameterDeclarationNode,
  ParseNativeOptions,
  SourcePosition,
  SourceRange,
  TypeReferenceNode,
  WorkerDeclarationNode,
  WorkerOperationDeclarationNode,
} from "./types.js";

export const NATIVE_LANGUAGE_ID = "tiangz-native";
export const NATIVE_LANGUAGE_VERSION = "0.1";
