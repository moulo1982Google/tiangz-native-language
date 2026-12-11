export interface SourcePosition {
  readonly offset: number;
  readonly line: number;
  readonly character: number;
}

export interface SourceRange {
  readonly start: SourcePosition;
  readonly end: SourcePosition;
}

export type DiagnosticSeverity = "error" | "warning";

export interface NativeDiagnostic {
  readonly uri: string;
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly range: SourceRange;
}

export interface IdentifierNode {
  readonly name: string;
  readonly range: SourceRange;
}

export interface NumberLiteralNode {
  readonly raw: string;
  readonly value: number;
  readonly range: SourceRange;
}

export interface TypeReferenceNode {
  readonly name: string;
  readonly range: SourceRange;
}

export interface AnnotationNode {
  readonly name: IdentifierNode;
  readonly arguments: readonly NumberLiteralNode[];
  readonly range: SourceRange;
}

export interface NamespaceNode {
  readonly name: IdentifierNode;
  readonly range: SourceRange;
}

export interface FieldDeclarationNode {
  readonly annotations: readonly AnnotationNode[];
  readonly readonly: boolean;
  readonly name: IdentifierNode;
  readonly type: TypeReferenceNode;
  readonly defaultValue?: NumberLiteralNode;
  readonly range: SourceRange;
}

export interface EntityDeclarationNode {
  readonly kind: "entity";
  readonly annotations: readonly AnnotationNode[];
  readonly abstract: boolean;
  readonly name: IdentifierNode;
  readonly parent?: IdentifierNode;
  readonly fields: readonly FieldDeclarationNode[];
  readonly range: SourceRange;
}

export interface ParameterDeclarationNode {
  readonly name: IdentifierNode;
  readonly type: TypeReferenceNode;
  readonly range: SourceRange;
}

export interface OperationDeclarationNode {
  readonly kind: "operation";
  readonly name: IdentifierNode;
  readonly parameters: readonly ParameterDeclarationNode[];
  readonly returnType: TypeReferenceNode;
  readonly range: SourceRange;
}

export interface WorkerOperationDeclarationNode {
  readonly kind: "workerOperation";
  readonly annotations: readonly AnnotationNode[];
  readonly name: IdentifierNode;
  readonly parameters: readonly ParameterDeclarationNode[];
  readonly returnType: TypeReferenceNode;
  readonly range: SourceRange;
}

export interface WorkerDeclarationNode {
  readonly kind: "worker";
  readonly name: IdentifierNode;
  readonly operations: readonly WorkerOperationDeclarationNode[];
  readonly range: SourceRange;
}

export type DeclarationNode = EntityDeclarationNode | OperationDeclarationNode | WorkerDeclarationNode;

export interface NativeDocument {
  readonly uri: string;
  readonly namespace?: NamespaceNode;
  readonly declarations: readonly DeclarationNode[];
  readonly diagnostics: readonly NativeDiagnostic[];
}

export interface NativeSource {
  readonly uri: string;
  readonly text: string;
}

export interface ParseNativeOptions {
  readonly maxDiagnostics?: number;
  readonly maxTokens?: number;
}

export interface NativeFieldModel {
  readonly memberId?: number;
  readonly storage: "default" | "hot" | "cold";
  readonly transient: boolean;
  readonly readonly: boolean;
  readonly name: string;
  readonly type: string;
  readonly defaultValue?: string;
  readonly range: SourceRange;
}

/** `@queued`只允许排队写入；`@transactional`只允许事务写入。 / `@queued` allows queued writes only; `@transactional` allows transactional writes only. */
export type NativePersistenceWriteMode = "queued" | "transactional";

export interface NativeEntityModel {
  readonly namespace: string;
  readonly sourceFile: string;
  readonly typeId?: number;
  readonly component: boolean;
  readonly replicated: boolean;
  readonly persistenceVersion?: number;
  /** 缺省为普通写入；标记后生成器只暴露对应写法。 / Omitted for ordinary writes; markers restrict generated write methods. */
  readonly persistenceWriteMode?: NativePersistenceWriteMode;
  readonly abstract: boolean;
  readonly name: string;
  readonly parent?: string;
  readonly fields: readonly NativeFieldModel[];
  readonly range: SourceRange;
}

export interface NativeOperationParameterModel {
  readonly name: string;
  readonly type: string;
  readonly range: SourceRange;
}

export interface NativeOperationModel {
  readonly namespace: string;
  readonly sourceFile: string;
  readonly name: string;
  readonly params: readonly NativeOperationParameterModel[];
  readonly returnType: string;
  readonly range: SourceRange;
}

/** 绑定到 Native Worker 的异步二进制 v2 操作语义模型。 / Semantic model for an async binary v2 operation bound to a Native Worker. */
export interface NativeWorkerOperationModel {
  readonly namespace: string;
  readonly sourceFile: string;
  readonly workerName: string;
  readonly name: string;
  readonly opId: number;
  readonly params: readonly NativeOperationParameterModel[];
  readonly returnType: string;
  readonly range: SourceRange;
}

export interface NativeSemanticModel {
  readonly entities: readonly NativeEntityModel[];
  readonly operations: readonly NativeOperationModel[];
  readonly workerOperations?: readonly NativeWorkerOperationModel[];
}

export interface NativeWorkspaceAnalysis {
  readonly documents: readonly NativeDocument[];
  readonly model: NativeSemanticModel;
  readonly diagnostics: readonly NativeDiagnostic[];
}
