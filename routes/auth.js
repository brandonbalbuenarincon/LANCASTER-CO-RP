
const express = require("express");
const bcrypt = require("bcrypt");
const { Pool } = require("pg");

const router = express.Router();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

const ROLES = [
    "system_admin",
    "supervisor",
    "dispatcher",
    "agency_admin",
    "member"
];

function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            error: "You must be logged in."
        });
    }
    next();
}

function requireAccountManager(req, res, next) {
    const role = req.session.user.role;

    if (!["system_admin", "agency_admin"].includes(role)) {
        return res.status(403).json({
            error: "You do not have permission to manage accounts."
        });
    }

    next();
}

function canManageTarget(req, target) {
    const current = req.session.user;

    if (current.role === "system_admin") {
        return true;
    }

    return current.role === "agency_admin" &&
        target.agency_id === current.agencyId &&
        target.role === "member";
}

async function writeAudit(userId, action, details) {
    try {
        await pool.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1, $2, $3)`,
            [userId, action, details]
        );
    } catch (error) {
        console.error("Account audit log error:", error.message);
    }
}

// LOGIN
router.post("/login", async (req, res) => {
    try {
        const username = String(req.body.username || "")
            .trim()
            .toLowerCase();

        const password = String(req.body.password || "");

        if (!username || !password) {
            return res.status(400).json({
                error: "Username and password are required."
            });
        }

        const result = await pool.query(
            `SELECT id, username, password_hash,
                    display_name, role, agency_id, active
             FROM users
             WHERE username = $1
             LIMIT 1`,
            [username]
        );

        if (!result.rowCount) {
            return res.status(401).json({
                error: "Invalid username or password."
            });
        }

        const user = result.rows[0];

        if (!user.active) {
            return res.status(403).json({
                error: "This account is inactive."
            });
        }

        const validPassword = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                error: "Invalid username or password."
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                console.error("Session error:", error);
                return res.status(500).json({
                    error: "Unable to create login session."
                });
            }

            req.session.user = {
                id: user.id,
                username: user.username,
                displayName: user.display_name,
                role: user.role,
                agencyId: user.agency_id
            };

            req.session.save((saveError) => {
                if (saveError) {
                    console.error("Session save error:", saveError);
                    return res.status(500).json({
                        error: "Unable to save login session."
                    });
                }

                res.json({
                    success: true,
                    user: req.session.user
                });
            });
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({
            error: "An internal server error occurred."
        });
    }
});

// CURRENT USER
router.get("/me", (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({
            error: "Not logged in."
        });
    }

    res.json({
        success: true,
        user: req.session.user
    });
});

// LIST ACCOUNTS
router.get("/users", requireLogin, requireAccountManager, async (req, res) => {
    try {
        let result;

        if (req.session.user.role === "agency_admin") {
            result = await pool.query(
                `SELECT u.id, u.username, u.display_name,
                        u.role, u.agency_id, u.active,
                        a.name AS agency_name
                 FROM users u
                 LEFT JOIN agencies a ON a.id = u.agency_id
                 WHERE u.agency_id = $1
                   AND u.role = 'member'
                 ORDER BY u.username`,
                [req.session.user.agencyId]
            );
        } else {
            result = await pool.query(
                `SELECT u.id, u.username, u.display_name,
                        u.role, u.agency_id, u.active,
                        a.name AS agency_name
                 FROM users u
                 LEFT JOIN agencies a ON a.id = u.agency_id
                 ORDER BY u.username`
            );
        }

        res.json({
            success: true,
            users: result.rows
        });

    } catch (error) {
        console.error("List users error:", error);
        res.status(500).json({
            error: "Unable to load user accounts."
        });
    }
});

// CREATE ACCOUNT
router.post("/users", requireLogin, requireAccountManager, async (req, res) => {
    try {
        const username = String(req.body.username || "")
            .trim()
            .toLowerCase();

        const displayName = String(req.body.displayName || "").trim();
        const password = String(req.body.password || "");
        let role = String(req.body.role || "").trim();
        let agencyId = req.body.agencyId ? Number(req.body.agencyId) : null;

        if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
            return res.status(400).json({
                error: "Username must be 3–30 characters and use letters, numbers, dots, underscores, or hyphens."
            });
        }

        if (!displayName || displayName.length > 80) {
            return res.status(400).json({
                error: "Enter a display name of up to 80 characters."
            });
        }

        if (password.length < 10) {
            return res.status(400).json({
                error: "Temporary password must be at least 10 characters."
            });
        }

        if (req.session.user.role === "agency_admin") {
            role = "member";
            agencyId = Number(req.session.user.agencyId);
        } else if (!ROLES.includes(role)) {
            return res.status(400).json({
                error: "Select a valid account role."
            });
        }

        if (["agency_admin", "member"].includes(role)) {
            if (!Number.isInteger(agencyId) || agencyId < 1) {
                return res.status(400).json({
                    error: "An agency is required for this role."
                });
            }

            const agency = await pool.query(
                "SELECT id FROM agencies WHERE id = $1 AND active = TRUE",
                [agencyId]
            );

            if (!agency.rowCount) {
                return res.status(400).json({
                    error: "Selected agency was not found or is inactive."
                });
            }
        } else {
            agencyId = null;
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await pool.query(
            `INSERT INTO users
                (username, password_hash, display_name, role, agency_id, active)
             VALUES ($1, $2, $3, $4, $5, TRUE)
             RETURNING id, username, display_name, role, agency_id, active`,
            [username, passwordHash, displayName, role, agencyId]
        );

        await writeAudit(
            req.session.user.id,
            "User account created",
            "Created account " + username + " with role " + role
        );

        res.status(201).json({
            success: true,
            user: result.rows[0]
        });

    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                error: "That username is already in use."
            });
        }

        console.error("Create user error:", error);
        res.status(500).json({
            error: "Unable to create user account."
        });
    }
});

// UPDATE ACCOUNT
router.patch("/users/:id", requireLogin, requireAccountManager, async (req, res) => {
    try {
        const userId = Number(req.params.id);

        if (!Number.isInteger(userId) || userId < 1) {
            return res.status(400).json({
                error: "Invalid user ID."
            });
        }

        if (userId === Number(req.session.user.id)) {
            return res.status(403).json({
                error: "You cannot modify your own account here."
            });
        }

        const targetResult = await pool.query(
            "SELECT id, role, agency_id FROM users WHERE id = $1",
            [userId]
        );

        if (!targetResult.rowCount) {
            return res.status(404).json({
                error: "User account not found."
            });
        }

        const target = targetResult.rows[0];

        if (!canManageTarget(req, target)) {
            return res.status(403).json({
                error: "You cannot manage this account."
            });
        }

        const displayName = String(req.body.displayName || "").trim();

        if (!displayName || displayName.length > 80) {
            return res.status(400).json({
                error: "Enter a valid display name."
            });
        }

        let active = req.body.active;

        if (typeof active !== "boolean") {
            return res.status(400).json({
                error: "Select a valid account status."
            });
        }

        let role = target.role;
        let agencyId = target.agency_id;

        if (req.session.user.role === "system_admin") {
            role = String(req.body.role || "").trim();
            agencyId = req.body.agencyId
                ? Number(req.body.agencyId)
                : null;

            if (!ROLES.includes(role)) {
                return res.status(400).json({
                    error: "Select a valid account role."
                });
            }

            if (["agency_admin", "member"].includes(role)) {
                if (!Number.isInteger(agencyId) || agencyId < 1) {
                    return res.status(400).json({
                        error: "An agency is required for this role."
                    });
                }

                const agency = await pool.query(
                    "SELECT id FROM agencies WHERE id = $1 AND active = TRUE",
                    [agencyId]
                );

                if (!agency.rowCount) {
                    return res.status(400).json({
                        error: "Selected agency was not found or is inactive."
                    });
                }
            } else {
                agencyId = null;
            }
        }

        const result = await pool.query(
            `UPDATE users
             SET display_name = $1,
                 role = $2,
                 agency_id = $3,
                 active = $4
             WHERE id = $5
             RETURNING id, username, display_name, role, agency_id, active`,
            [displayName, role, agencyId, active, userId]
        );

        await writeAudit(
            req.session.user.id,
            "User account updated",
            "Updated account " + result.rows[0].username
        );

        res.json({
            success: true,
            user: result.rows[0]
        });

    } catch (error) {
        console.error("Update user error:", error);
        res.status(500).json({
            error: "Unable to update user account."
        });
    }
});

// RESET ACCOUNT PASSWORD
router.post(
    "/users/:id/reset-password",
    requireLogin,
    requireAccountManager,
    async (req, res) => {
        try {
            const userId = Number(req.params.id);
            const newPassword = String(req.body.newPassword || "");

            if (!Number.isInteger(userId) || userId < 1) {
                return res.status(400).json({
                    error: "Invalid user ID."
                });
            }

            if (userId === Number(req.session.user.id)) {
                return res.status(403).json({
                    error: "Use a separate password-change process for your own account."
                });
            }

            if (newPassword.length < 10) {
                return res.status(400).json({
                    error: "New password must be at least 10 characters."
                });
            }

            const targetResult = await pool.query(
                "SELECT id, username, role, agency_id FROM users WHERE id = $1",
                [userId]
            );

            if (!targetResult.rowCount) {
                return res.status(404).json({
                    error: "User account not found."
                });
            }

            const target = targetResult.rows[0];

            if (!canManageTarget(req, target)) {
                return res.status(403).json({
                    error: "You cannot reset this account's password."
                });
            }

            const passwordHash = await bcrypt.hash(newPassword, 12);

            await pool.query(
                "UPDATE users SET password_hash = $1 WHERE id = $2",
                [passwordHash, userId]
            );

            await writeAudit(
                req.session.user.id,
                "User password reset",
                "Reset password for " + target.username
            );

            res.json({
                success: true,
                message: "Password reset successfully."
            });

        } catch (error) {
            console.error("Password reset error:", error);
            res.status(500).json({
                error: "Unable to reset password."
            });
        }
    }
);

// LOGOUT
router.post("/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                error: "Unable to sign out."
            });
        }

        res.clearCookie("webcad.sid");

        res.json({
            success: true
        });
    });
});

module.exports = router;
