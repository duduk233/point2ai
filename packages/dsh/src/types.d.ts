declare module '@deepseek-ai/cordis' {
  export interface Context {
    effect(fn: () => void | (() => void), label?: string): void;
    tools: {
      register(tool: unknown): void;
    };
    skills: {
      register(skill: {
        name: string;
        description: string;
        source: 'runtime' | string;
        content: string;
      }): void;
    };
    webServer: {
      register(route: {
        kind: 'prefix';
        path: string;
        handler: (
          req: import('node:http').IncomingMessage,
          res: import('node:http').ServerResponse,
        ) => void | Promise<void>;
      }): () => void;
    };
  }
}

declare module '@deepseek-ai/dsh-tools' {
  export interface ToolParameterSpec {
    type: string;
    description?: string;
    required?: boolean;
    enum?: readonly string[];
    items?: ToolParameterSpec;
  }

  export interface DefineToolOptions<TArgs = Record<string, unknown>, TResult = unknown> {
    name: string;
    description: string;
    parameters: Record<string, ToolParameterSpec>;
    output: {
      schema: { type: string };
      render: (
        args: TArgs,
        value: TResult,
      ) => Array<{ type: 'text'; text: string }>;
    };
    timeoutMs?: number;
    isConcurrencySafe?: (args: TArgs) => boolean;
    execute: (
      args: TArgs,
      exec: { signal?: AbortSignal },
    ) => Promise<TResult> | TResult;
  }

  export function defineTool<TArgs = Record<string, unknown>, TResult = unknown>(
    options: DefineToolOptions<TArgs, TResult>,
  ): unknown;
}

declare module '*.css' {
  const cssText: string;
  export default cssText;
}

interface Window {
  __ModuleLoader__?: {
    load(mod: {
      id: string;
      factory: (require: (id: string) => unknown) => unknown;
    }): void;
  };
}
