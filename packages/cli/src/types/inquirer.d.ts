declare module 'inquirer' {
  export interface InquirerQuestion {
    readonly type: string;
    readonly name: string;
    readonly message: string;
    readonly choices?: readonly unknown[] | undefined;
    readonly default?: unknown;
  }

  export interface InquirerNamespace {
    prompt<T extends Record<string, unknown>>(questions: readonly InquirerQuestion[]): Promise<T>;
  }

  const inquirer: InquirerNamespace;
  export default inquirer;
}
