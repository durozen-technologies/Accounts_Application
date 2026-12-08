require("dotenv").config({ path: require("node:path").join(__dirname, ".env") });

const { Client } = require("pg");

const client = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    connectionTimeoutMillis: 5000
});

async function inspectMigrations() {
    try {
        await client.connect();
        await client.query("BEGIN READ ONLY");

        const columns = await client.query(`
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'migrations'
            ORDER BY ordinal_position
        `);

        console.log("Migration table columns:");
        console.table(columns.rows);

        const result = await client.query(`
            SELECT *
            FROM public.migrations
            ORDER BY id
        `);

        console.log("Migration history records:");
        console.table(result.rows);

    } catch (error) {
        console.log("Inspection failed:", error.message);
    } finally {
        await client.query("ROLLBACK").catch(() => {});
        await client.end().catch(() => {});
    }
}

inspectMigrations();
