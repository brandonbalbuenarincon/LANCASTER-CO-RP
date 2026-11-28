
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === "production"
        ? { rejectUnauthorized: false }
        : false
});

async function runMigration() {
    try {
        const migrationPath = path.join(
            __dirname,
            "..",
            "database",
            "migrations",
            "001_response_boxes.sql"
        );

        const sql = fs.readFileSync(migrationPath, "utf8");

        console.log("Connecting to database...");
        await pool.query(sql);

        console.log("Migration completed successfully!");

        const result = await pool.query(`
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name IN (
                'response_boxes',
                'response_box_units',
                'incident_response_boxes'
              )
            ORDER BY table_name
        `);

        console.log("Verified mapping tables:");

        for (const row of result.rows) {
            console.log("-", row.table_name);
        }

        const columns = await pool.query(`
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'incidents'
              AND column_name IN ('latitude', 'longitude')
            ORDER BY column_name
        `);

        console.log("Verified incident coordinate columns:");

        for (const row of columns.rows) {
            console.log("-", row.column_name);
        }

    } catch (error) {
        console.error("Migration failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

runMigration();
