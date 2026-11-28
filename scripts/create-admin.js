
const { Pool } = require("pg");
const bcrypt = require("bcrypt");
const readline = require("readline");
require("dotenv").config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false
    }
});

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function ask(question) {
    return new Promise(resolve => rl.question(question, resolve));
}

async function main() {
    try {
        const existing = await pool.query(
            "SELECT id FROM users WHERE role = 'system_admin' LIMIT 1"
        );

        if (existing.rowCount) {
            console.log("A system administrator already exists.");
            return;
        }

        const username = (await ask("Administrator username: "))
            .trim().toLowerCase();

        const displayName = (await ask("Display name: ")).trim();

        const password = await ask("New administrator password: ");
        const confirm = await ask("Confirm password: ");

        if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
            throw new Error("Invalid username.");
        }

        if (!displayName || password.length < 12) {
            throw new Error(
                "Display name required; password must be at least 12 characters."
            );
        }

        if (password !== confirm) {
            throw new Error("Passwords do not match.");
        }

        const hash = await bcrypt.hash(password, 12);

        await pool.query(
            `INSERT INTO users
            (username, password_hash, display_name, role)
            VALUES ($1, $2, $3, 'system_admin')`,
            [username, hash, displayName]
        );

        console.log("Administrator account created successfully!");

    } finally {
        rl.close();
        await pool.end();
    }
}

main().catch(error => {
    console.error("Setup error:", error.message);
    process.exitCode = 1;
});
