/** Trusted synchronous storage port. A write transaction must serialize with other
 * writers and roll back on throw. In production scope the store to one mail domain. */
export interface MailChannelTransaction {
  get<T>(partition: string, key: string): T | undefined;
  put<T>(partition: string, key: string, value: T): void;
  list<T>(partition: string): T[];
}

export interface MailChannelStore {
  transaction<T>(operation: (records: MailChannelTransaction) => T): T;
}

interface MailSqliteStatement {
  get(...values: string[]): unknown;
  all(...values: string[]): unknown[];
  run(...values: string[]): unknown;
}

interface MailSqliteConnection {
  exec(sql: string): void;
  prepare(sql: string): MailSqliteStatement;
}

/** Adapter for a dedicated SQLite connection, including node:sqlite. The host owns its lifetime. */
export class SqliteMailChannelStore implements MailChannelStore {
  private readonly records: MailChannelTransaction;

  constructor(private readonly connection: MailSqliteConnection) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS agentplat_mail_record (
        partition TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (partition, key)
      ) WITHOUT ROWID
    `);
    const get = connection.prepare("SELECT value FROM agentplat_mail_record WHERE partition = ? AND key = ?");
    const put = connection.prepare(`
      INSERT INTO agentplat_mail_record (partition, key, value) VALUES (?, ?, ?)
      ON CONFLICT (partition, key) DO UPDATE SET value = excluded.value
    `);
    const list = connection.prepare("SELECT value FROM agentplat_mail_record WHERE partition = ?");
    this.records = {
      get: <T>(partition: string, key: string) => {
        const row = get.get(partition, key) as { value: string } | undefined;
        return row && JSON.parse(row.value) as T;
      },
      put: (partition, key, value) => { put.run(partition, key, JSON.stringify(value)); },
      list: <T>(partition: string) =>
        (list.all(partition) as { value: string }[]).map(row => JSON.parse(row.value) as T),
    };
  }

  transaction<T>(operation: (records: MailChannelTransaction) => T): T {
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = operation(this.records);
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }
}
