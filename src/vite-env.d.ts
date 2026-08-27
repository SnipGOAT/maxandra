/// <reference types="vite/client" />

declare module "sql.js/dist/sql-wasm.wasm?url" {
  const src: string;
  export default src;
}

declare module "sql.js" {
  export type SqlValue = string | number | Uint8Array | null;
  export interface Statement {
    bind(params?: SqlValue[]): boolean;
    step(): boolean;
    getAsObject(params?: Record<string, unknown>): Record<string, unknown>;
    free(): boolean;
    run(params?: SqlValue[]): void;
  }
  export interface Database {
    run(sql: string, params?: SqlValue[]): Database;
    exec(sql: string): unknown[];
    prepare(sql: string): Statement;
    export(): Uint8Array;
    close(): void;
  }
  export interface SqlJsStatic {
    Database: new (data?: Uint8Array | null) => Database;
  }
  export interface InitSqlJsOptions {
    locateFile?: (file: string) => string;
  }
  export default function initSqlJs(options?: InitSqlJsOptions): Promise<SqlJsStatic>;
}
