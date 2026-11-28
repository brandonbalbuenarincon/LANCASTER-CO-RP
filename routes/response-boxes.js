
const express = require("express");
const booleanValidModule = require("@turf/boolean-valid");

const booleanValid =
    typeof booleanValidModule === "function"
        ? booleanValidModule
        : typeof booleanValidModule.default === "function"
            ? booleanValidModule.default
            : typeof booleanValidModule.booleanValid === "function"
                ? booleanValidModule.booleanValid
                : null;

const router = express.Router();

const COUNTY_ROLES = ["system_admin", "supervisor", "dispatcher"];
const MANAGER_ROLES = ["system_admin", "agency_admin"];

function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ error: "You must be logged in." });
    }
    next();
}

function validId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function isCountyRole(user) {
    return COUNTY_ROLES.includes(user.role);
}

function validateBoundary(input) {
    try {
        if (!input || typeof input !== "object") return false;

        let feature;

        if (input.type === "Feature") {
            feature = input;
        } else if (["Polygon", "MultiPolygon"].includes(input.type)) {
            feature = {
                type: "Feature",
                properties: {},
                geometry: input
            };
        } else {
            return false;
        }

        const geometry = feature.geometry;

        if (
            !geometry ||
            !["Polygon", "MultiPolygon"].includes(geometry.type) ||
            !Array.isArray(geometry.coordinates)
        ) {
            return false;
        }

        function checkCoordinates(value) {
            if (!Array.isArray(value)) return false;

            if (
                value.length >= 2 &&
                typeof value[0] === "number" &&
                typeof value[1] === "number"
            ) {
                const [longitude, latitude] = value;

                return (
                    Number.isFinite(longitude) &&
                    Number.isFinite(latitude) &&
                    longitude >= -180 &&
                    longitude <= 180 &&
                    latitude >= -90 &&
                    latitude <= 90
                );
            }

            return value.length > 0 && value.every(checkCoordinates);
        }

        if (!checkCoordinates(geometry.coordinates)) return false;
        if (typeof booleanValid !== "function") return false;

        return booleanValid(feature) === true;
    } catch (error) {
        console.error("Boundary validation error:", error);
        return false;
    }
}

function requireBoxManager(req, res, next) {
    if (!MANAGER_ROLES.includes(req.session.user.role)) {
        return res.status(403).json({
            error: "Only system administrators and agency administrators can manage response boxes."
        });
    }
    next();
}

function canManageAgency(user, agencyId) {
    if (user.role === "system_admin") return true;

    return (
        user.role === "agency_admin" &&
        Number(user.agencyId) === Number(agencyId)
    );
}

module.exports = function createResponseBoxRoutes(pool, io) {

    // LOAD RESPONSE BOXES
    router.get("/response-boxes", requireLogin, async (req, res) => {
        try {
            let result;

            if (isCountyRole(req.session.user)) {
                result = await pool.query(
                    `SELECT rb.id, rb.agency_id, rb.name,
                            rb.description, rb.boundary_geojson,
                            rb.active, a.name AS agency_name,
                            a.agency_type
                     FROM response_boxes rb
                     JOIN agencies a ON a.id = rb.agency_id
                     WHERE rb.active = TRUE
                       AND a.active = TRUE
                     ORDER BY a.name, rb.name`
                );
            } else {
                result = await pool.query(
                    `SELECT rb.id, rb.agency_id, rb.name,
                            rb.description, rb.boundary_geojson,
                            rb.active, a.name AS agency_name,
                            a.agency_type
                     FROM response_boxes rb
                     JOIN agencies a ON a.id = rb.agency_id
                     WHERE rb.active = TRUE
                       AND a.active = TRUE
                       AND rb.agency_id = $1
                     ORDER BY rb.name`,
                    [req.session.user.agencyId || 0]
                );
            }

            res.json({
                success: true,
                responseBoxes: result.rows
            });
        } catch (error) {
            console.error("Load response boxes error:", error);
            res.status(500).json({
                error: "Unable to load response boxes."
            });
        }
    });

    // CREATE RESPONSE BOX
    router.post(
        "/response-boxes",
        requireLogin,
        requireBoxManager,
        async (req, res) => {
            const user = req.session.user;

            const name = String(req.body.name || "").trim();
            const description = String(req.body.description || "").trim();
            const boundary = req.body.boundary;

            let agencyId = validId(req.body.agencyId);

            if (user.role === "agency_admin") {
                agencyId = validId(user.agencyId);
            }

            if (
                !agencyId ||
                !name ||
                name.length > 120 ||
                description.length > 1000 ||
                !validateBoundary(boundary)
            ) {
                return res.status(400).json({
                    error: "Enter a valid agency, name, description, and GeoJSON boundary."
                });
            }

            if (!canManageAgency(user, agencyId)) {
                return res.status(403).json({
                    error: "You cannot manage response boxes for this agency."
                });
            }

            try {
                const agency = await pool.query(
                    `SELECT id FROM agencies
                     WHERE id = $1 AND active = TRUE`,
                    [agencyId]
                );

                if (!agency.rowCount) {
                    return res.status(404).json({
                        error: "Agency not found or inactive."
                    });
                }

                const result = await pool.query(
                    `INSERT INTO response_boxes
                        (agency_id, name, description,
                         boundary_geojson, created_by)
                     VALUES ($1, $2, $3, $4::jsonb, $5)
                     RETURNING *`,
                    [
                        agencyId,
                        name,
                        description || null,
                        JSON.stringify(boundary),
                        user.id
                    ]
                );

                if (io) io.emit("response-boxes-updated");

                res.status(201).json({
                    success: true,
                    responseBox: result.rows[0]
                });
            } catch (error) {
                if (error.code === "23505") {
                    return res.status(409).json({
                        error: "That response-box name already exists for this agency."
                    });
                }

                console.error("Create response box error:", error);
                res.status(500).json({
                    error: "Unable to create response box."
                });
            }
        }
    );

    // UPDATE RESPONSE BOX
    router.patch(
        "/response-boxes/:id",
        requireLogin,
        requireBoxManager,
        async (req, res) => {
            const boxId = validId(req.params.id);

            if (!boxId) {
                return res.status(400).json({
                    error: "Invalid response-box ID."
                });
            }

            try {
                const existing = await pool.query(
                    `SELECT * FROM response_boxes WHERE id = $1`,
                    [boxId]
                );

                if (!existing.rowCount) {
                    return res.status(404).json({
                        error: "Response box not found."
                    });
                }

                const box = existing.rows[0];

                if (!canManageAgency(req.session.user, box.agency_id)) {
                    return res.status(403).json({
                        error: "You cannot edit this agency's response box."
                    });
                }

                const name = req.body.name === undefined
                    ? box.name
                    : String(req.body.name).trim();

                const description = req.body.description === undefined
                    ? box.description
                    : String(req.body.description).trim();

                const active = req.body.active === undefined
                    ? box.active
                    : req.body.active;

                const boundary = req.body.boundary === undefined
                    ? box.boundary_geojson
                    : req.body.boundary;

                if (
                    !name ||
                    name.length > 120 ||
                    String(description || "").length > 1000 ||
                    typeof active !== "boolean" ||
                    !validateBoundary(boundary)
                ) {
                    return res.status(400).json({
                        error: "Invalid response-box information or boundary."
                    });
                }

                const result = await pool.query(
                    `UPDATE response_boxes
                     SET name = $1,
                         description = $2,
                         active = $3,
                         boundary_geojson = $4::jsonb,
                         updated_at = NOW()
                     WHERE id = $5
                     RETURNING *`,
                    [
                        name,
                        description || null,
                        active,
                        JSON.stringify(boundary),
                        boxId
                    ]
                );

                if (io) io.emit("response-boxes-updated");

                res.json({
                    success: true,
                    responseBox: result.rows[0]
                });
            } catch (error) {
                if (error.code === "23505") {
                    return res.status(409).json({
                        error: "That response-box name already exists for this agency."
                    });
                }

                console.error("Update response box error:", error);
                res.status(500).json({
                    error: "Unable to update response box."
                });
            }
        }
    );

    // LOAD SAVED UNIT ASSIGNMENTS FOR A RESPONSE BOX
    router.get(
        "/response-boxes/:id/units",
        requireLogin,
        requireBoxManager,
        async (req, res) => {
            const boxId = validId(req.params.id);

            if (!boxId) {
                return res.status(400).json({
                    error: "Invalid response-box ID."
                });
            }

            try {
                const boxResult = await pool.query(
                    `SELECT id, agency_id
                     FROM response_boxes
                     WHERE id = $1`,
                    [boxId]
                );

                if (!boxResult.rowCount) {
                    return res.status(404).json({
                        error: "Response box not found."
                    });
                }

                const box = boxResult.rows[0];

                if (!canManageAgency(req.session.user, box.agency_id)) {
                    return res.status(403).json({
                        error: "You cannot manage this response box."
                    });
                }

                const result = await pool.query(
                    `SELECT rbu.unit_id,
                            rbu.assignment_type,
                            rbu.sort_order,
                            un.unit_number,
                            un.unit_type,
                            un.status
                     FROM response_box_units rbu
                     JOIN units un ON un.id = rbu.unit_id
                     WHERE rbu.box_id = $1
                       AND un.agency_id = $2
                     ORDER BY
                       CASE WHEN rbu.assignment_type = 'primary'
                            THEN 0 ELSE 1 END,
                       rbu.sort_order,
                       un.unit_number`,
                    [boxId, box.agency_id]
                );

                res.json({
                    success: true,
                    assignments: result.rows
                });
            } catch (error) {
                console.error("Load response-box assignments error:", error);
                res.status(500).json({
                    error: "Unable to load unit assignments."
                });
            }
        }
    );

    // SAVE PRIMARY AND BACKUP UNIT ASSIGNMENTS
    router.put(
        "/response-boxes/:id/units",
        requireLogin,
        requireBoxManager,
        async (req, res) => {
            const boxId = validId(req.params.id);
            const assignments = req.body.assignments;

            if (
                !boxId ||
                !Array.isArray(assignments) ||
                assignments.length > 100
            ) {
                return res.status(400).json({
                    error: "Provide a valid box ID and assignment list."
                });
            }

            const seen = new Set();

            for (const item of assignments) {
                if (!item || typeof item !== "object") {
                    return res.status(400).json({
                        error: "One or more unit assignments are invalid."
                    });
                }

                const unitId = validId(item.unitId);
                const assignmentType = String(
                    item.assignmentType || ""
                ).toLowerCase();
                const sortOrder = Number(item.sortOrder || 0);

                if (
                    !unitId ||
                    !["primary", "backup"].includes(assignmentType) ||
                    !Number.isInteger(sortOrder) ||
                    sortOrder < 0 ||
                    seen.has(unitId)
                ) {
                    return res.status(400).json({
                        error: "One or more unit assignments are invalid."
                    });
                }

                seen.add(unitId);
            }

            const client = await pool.connect();

            try {
                await client.query("BEGIN");

                const boxResult = await client.query(
                    `SELECT id, agency_id
                     FROM response_boxes
                     WHERE id = $1
                     FOR UPDATE`,
                    [boxId]
                );

                if (!boxResult.rowCount) {
                    await client.query("ROLLBACK");
                    return res.status(404).json({
                        error: "Response box not found."
                    });
                }

                const box = boxResult.rows[0];

                if (!canManageAgency(req.session.user, box.agency_id)) {
                    await client.query("ROLLBACK");
                    return res.status(403).json({
                        error: "You cannot manage this response box."
                    });
                }

                const unitIds = assignments.map(item => validId(item.unitId));

                if (unitIds.length) {
                    const units = await client.query(
                        `SELECT id FROM units
                         WHERE agency_id = $1
                           AND id = ANY($2::int[])`,
                        [box.agency_id, unitIds]
                    );

                    if (units.rowCount !== unitIds.length) {
                        await client.query("ROLLBACK");
                        return res.status(400).json({
                            error: "Every assigned unit must belong to the response box's agency."
                        });
                    }
                }

                await client.query(
                    `DELETE FROM response_box_units WHERE box_id = $1`,
                    [boxId]
                );

                for (const item of assignments) {
                    await client.query(
                        `INSERT INTO response_box_units
                            (box_id, unit_id, assignment_type, sort_order)
                         VALUES ($1, $2, $3, $4)`,
                        [
                            boxId,
                            validId(item.unitId),
                            String(item.assignmentType).toLowerCase(),
                            Number(item.sortOrder || 0)
                        ]
                    );
                }

                await client.query("COMMIT");

                if (io) io.emit("response-boxes-updated");

                res.json({
                    success: true,
                    message: "Response-box unit assignments saved."
                });
            } catch (error) {
                await client.query("ROLLBACK");
                console.error("Save response-box units error:", error);

                res.status(500).json({
                    error: "Unable to save unit assignments."
                });
            } finally {
                client.release();
            }
        }
    );

    // INCIDENT UNIT RECOMMENDATIONS
    router.get(
        "/incidents/:id/recommendations",
        requireLogin,
        async (req, res) => {
            const incidentId = validId(req.params.id);
            const user = req.session.user;

            if (!incidentId) {
                return res.status(400).json({
                    error: "Invalid incident ID."
                });
            }

            try {
                const incident = await pool.query(
                    `SELECT id FROM incidents WHERE id = $1`,
                    [incidentId]
                );

                if (!incident.rowCount) {
                    return res.status(404).json({
                        error: "Incident not found."
                    });
                }

                if (!isCountyRole(user)) {
                    if (!user.agencyId) {
                        return res.status(403).json({
                            error: "You cannot view this incident."
                        });
                    }

                    const access = await pool.query(
                        `SELECT EXISTS (
                            SELECT 1
                            FROM incident_agencies
                            WHERE incident_id = $1
                              AND agency_id = $2
                        ) OR EXISTS (
                            SELECT 1
                            FROM incident_units iu
                            JOIN units un ON un.id = iu.unit_id
                            WHERE iu.incident_id = $1
                              AND iu.cleared_at IS NULL
                              AND un.agency_id = $2
                        ) AS allowed`,
                        [incidentId, user.agencyId]
                    );

                    if (!access.rows[0].allowed) {
                        return res.status(403).json({
                            error: "You cannot view recommendations for this incident."
                        });
                    }
                }

                const result = await pool.query(
                    `SELECT rb.id AS box_id,
                            rb.name AS box_name,
                            a.id AS agency_id,
                            a.name AS agency_name,
                            un.id AS unit_id,
                            un.unit_number,
                            un.unit_type,
                            un.status,
                            rbu.assignment_type,
                            rbu.sort_order
                     FROM incident_response_boxes irb
                     JOIN response_boxes rb
                       ON rb.id = irb.response_box_id
                     JOIN agencies a
                       ON a.id = rb.agency_id
                     JOIN response_box_units rbu
                       ON rbu.box_id = rb.id
                     JOIN units un
                       ON un.id = rbu.unit_id
                     WHERE irb.incident_id = $1
                       AND rb.active = TRUE
                       AND a.active = TRUE
                     ORDER BY
                       CASE WHEN rbu.assignment_type = 'primary'
                            THEN 0 ELSE 1 END,
                       CASE WHEN un.status = 'Available'
                            THEN 0 ELSE 1 END,
                       rbu.sort_order,
                       a.name,
                       un.unit_number`,
                    [incidentId]
                );

                res.json({
                    success: true,
                    recommendations: result.rows
                });
            } catch (error) {
                console.error("Load unit recommendations error:", error);
                res.status(500).json({
                    error: "Unable to load unit recommendations."
                });
            }
        }
    );

    return router;
};
