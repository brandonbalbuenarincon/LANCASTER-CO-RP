
require("dotenv").config();

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const session = require("express-session");
const helmet = require("helmet");
const path = require("path");
const { Pool } = require("pg");
const PgSession = require("connect-pg-simple")(session);
const authRoutes = require("./routes/auth");
const createResponseBoxRoutes = require("./routes/response-boxes");
const {
    INCIDENT_PRIORITIES,
    INCIDENT_NATURES
} = require("./public/js/incident-config");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === "production"
        ? { rejectUnauthorized: false }
        : false
});

const UNIT_TYPES = [
    "Engine", "Tower", "Ladder", "Squirt", "Rescue", "Squad",
    "Ambulance", "Medic", "Patrol", "Chief", "Utility",
    "Duty Officer", "Battalion Chief", "Foam", "IALS", "QRS",
    "Traffic", "Fire Police", "Special OPS", "OPS (radio channels)",
    "Car", "Tanker", "Pumper Tanker", "Marine", "Inflatable",
    "SERT", "Field Comm", "Dispatch Center", "EMA", "Constable",
    "Hazmat", "UAS", "SAR", "ATV", "BIKE", "REHAB", "AIR",
    "COLLAPSE"
];

const UNIT_STATUSES = [
    "Available",
    "Available on Incident",
    "En-Route",
    "On Scene",
    "Transporting",
    "Arrived at Phone",
    "Arrived at Location",
    "Out of Service",
    "No Response"
];

const DESTINATIONS = [
    "PENN MED-LGH",
    "PENN MED-W&B",
    "UPMC-LITITZ",
    "PENN STATE-LMC",
    "PENN STATE-HERSHEY",
    "WELLSPAN-EPHRATA",
    "WELLSPAN-GOOD SAM",
    "PRISON",
    "STATION",
    "COURT",
    "LEBANON VA",
    "CORONERS OFFICE",
    "SCENE",
    "MISC."
];

const COUNTY_ROLES = ["system_admin", "supervisor", "dispatcher"];
const DISPATCH_ROLES = ["system_admin", "supervisor", "dispatcher", "agency_admin"];

const INCIDENT_STATUSES = [
    "Pending",
    "Working",
    "En Route",
    "On Scene",
    "Transporting",
    "Closed"
];

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: true }));

if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
}

app.use(session({
    store: new PgSession({
        conString: process.env.DATABASE_URL,
        tableName: "user_sessions",
        createTableIfMissing: true
    }),
    name: "webcad.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 8 * 60 * 60 * 1000
    }
}));

app.use("/api", authRoutes);
app.use("/api", createResponseBoxRoutes(pool, io));

// AUTHORIZATION HELPERS

function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ error: "You must be logged in." });
    }
    next();
}

function requireDispatchRole(req, res, next) {
    if (!DISPATCH_ROLES.includes(req.session.user.role)) {
        return res.status(403).json({
            error: "You do not have permission to perform this action."
        });
    }
    next();
}

function requireUnitManager(req, res, next) {
    if (!["system_admin", "supervisor", "agency_admin"].includes(req.session.user.role)) {
        return res.status(403).json({
            error: "You do not have permission to manage units."
        });
    }
    next();
}

function isCountyRole(user) {
    return COUNTY_ROLES.includes(user.role);
}

function validId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function getNatureCategory(type) {
    const normalized = String(type || "")
        .trim()
        .toUpperCase()
        .replace(/_/g, " ")
        .replace(/\s+/g, " ");

    if (normalized === "LAW ENFORCEMENT" || normalized === "POLICE") {
        return INCIDENT_NATURES.POLICE;
    }

    if (normalized === "FIRE") {
        return INCIDENT_NATURES.FIRE;
    }

    if (normalized === "EMS") {
        return INCIDENT_NATURES.EMS;
    }

    return null;
}

// RESPONSE BOX GEOGRAPHY
// GeoJSON coordinates use [longitude, latitude] order.

function pointOnSegment(point, start, end) {
    const epsilon = 1e-10;

    const cross =
        (point[1] - start[1]) * (end[0] - start[0]) -
        (point[0] - start[0]) * (end[1] - start[1]);

    if (Math.abs(cross) > epsilon) {
        return false;
    }

    const dot =
        (point[0] - start[0]) * (end[0] - start[0]) +
        (point[1] - start[1]) * (end[1] - start[1]);

    if (dot < -epsilon) {
        return false;
    }

    const lengthSquared =
        Math.pow(end[0] - start[0], 2) +
        Math.pow(end[1] - start[1], 2);

    return dot <= lengthSquared + epsilon;
}

function pointInRing(point, ring) {
    if (!Array.isArray(ring) || ring.length < 4) {
        return false;
    }

    let inside = false;

    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const current = ring[i];
        const previous = ring[j];

        if (
            !Array.isArray(current) ||
            !Array.isArray(previous) ||
            current.length < 2 ||
            previous.length < 2
        ) {
            continue;
        }

        if (pointOnSegment(point, previous, current)) {
            return true;
        }

        const intersects =
            ((current[1] > point[1]) !== (previous[1] > point[1])) &&
            (point[0] <
                ((previous[0] - current[0]) *
                    (point[1] - current[1])) /
                (previous[1] - current[1]) +
                current[0]);

        if (intersects) {
            inside = !inside;
        }
    }

    return inside;
}

function pointInPolygonCoordinates(point, rings) {
    if (!Array.isArray(rings) || !rings.length) {
        return false;
    }

    // The first ring is the outside boundary.
    if (!pointInRing(point, rings[0])) {
        return false;
    }

    // Remaining rings are holes.
    for (let i = 1; i < rings.length; i++) {
        if (pointInRing(point, rings[i])) {
            return false;
        }
    }

    return true;
}

function pointInGeoJSON(point, geojson) {
    if (!geojson || typeof geojson !== "object") {
        return false;
    }

    if (geojson.type === "Feature") {
        return pointInGeoJSON(point, geojson.geometry);
    }

    if (geojson.type === "Polygon") {
        return pointInPolygonCoordinates(point, geojson.coordinates);
    }

    if (geojson.type === "MultiPolygon") {
        return Array.isArray(geojson.coordinates) &&
            geojson.coordinates.some(polygon =>
                pointInPolygonCoordinates(point, polygon)
            );
    }

    if (geojson.type === "GeometryCollection") {
        return Array.isArray(geojson.geometries) &&
            geojson.geometries.some(geometry =>
                pointInGeoJSON(point, geometry)
            );
    }

    return false;
}

function validCoordinates(latitude, longitude) {
    return Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude >= -180 &&
        longitude <= 180;
}

// Find active response boxes containing the incident point.
// This only creates recommendations; it does not assign units.

async function matchIncidentToResponseBoxes(
    client,
    incidentId,
    latitude,
    longitude,
    userId
) {
    if (!validCoordinates(latitude, longitude)) {
        return [];
    }

    const boxesResult = await client.query(
        `SELECT id, agency_id, name, boundary_geojson
         FROM response_boxes
         WHERE active = TRUE`
    );

    const point = [longitude, latitude];
    const matches = [];

    for (const box of boxesResult.rows) {
        let boundary = box.boundary_geojson;

        if (typeof boundary === "string") {
            try {
                boundary = JSON.parse(boundary);
            } catch (error) {
                console.error(
                    "Invalid GeoJSON for response box:",
                    box.id,
                    error.message
                );
                continue;
            }
        }

        if (!pointInGeoJSON(point, boundary)) {
            continue;
        }

        await client.query(
            `INSERT INTO incident_response_boxes
                (incident_id, response_box_id, matched_at, matched_by)
             VALUES ($1, $2, NOW(), $3)
             ON CONFLICT DO NOTHING`,
            [incidentId, box.id, userId]
        );

        await client.query(
            `INSERT INTO incident_agencies (incident_id, agency_id)
             VALUES ($1, $2)
             ON CONFLICT DO NOTHING`,
            [incidentId, box.agency_id]
        );

        matches.push({
            id: box.id,
            name: box.name,
            agencyId: box.agency_id
        });
    }

    return matches;
}

// INCIDENT VISIBILITY

async function canViewIncident(db, incidentId, user) {
    if (isCountyRole(user)) return true;

    if (!user.agencyId) return false;

    const result = await db.query(
        `SELECT EXISTS (
            SELECT 1
            FROM incident_agencies ia
            WHERE ia.incident_id = $1 AND ia.agency_id = $2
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

    return result.rows[0].allowed === true;
}

async function canManageIncidentStatus(db, incidentId, user) {
    if (isCountyRole(user)) return true;

    if (!user.agencyId) return false;

    if (user.role === "agency_admin") {
        return canViewIncident(db, incidentId, user);
    }

    if (user.role === "member") {
        const result = await db.query(
            `SELECT EXISTS (
                SELECT 1
                FROM incident_units iu
                JOIN units un ON un.id = iu.unit_id
                JOIN unit_members um ON um.unit_id = un.id
                WHERE iu.incident_id = $1
                  AND iu.cleared_at IS NULL
                  AND un.agency_id = $2
                  AND um.user_id = $3
            ) AS allowed`,
            [incidentId, user.agencyId, user.id]
        );

        return result.rows[0].allowed === true;
    }

    return false;
}

// INCIDENT SETUP

app.get("/api/incident-setup", requireLogin, (req, res) => {
    res.json({
        priorities: INCIDENT_PRIORITIES,
        natures: {
            "LAW ENFORCEMENT": INCIDENT_NATURES.POLICE,
            "POLICE": INCIDENT_NATURES.POLICE,
            "FIRE": INCIDENT_NATURES.FIRE,
            "EMS": INCIDENT_NATURES.EMS
        }
    });
});

// UNIT SETUP

app.get("/api/unit-setup", requireLogin, (req, res) => {
    res.json({
        unitTypes: UNIT_TYPES,
        statuses: UNIT_STATUSES,
        destinations: DESTINATIONS
    });
});

// CREATE INCIDENT
// Saves coordinates and matches the incident against active response boxes.

app.post("/api/incidents", requireLogin, requireDispatchRole, async (req, res) => {
    const {
        type, priority, nature, agency, location,
        municipality, crossStreet, caller, phone, comments
    } = req.body;

    const latitudeProvided =
        req.body.latitude !== undefined &&
        req.body.latitude !== null &&
        req.body.latitude !== "";

    const longitudeProvided =
        req.body.longitude !== undefined &&
        req.body.longitude !== null &&
        req.body.longitude !== "";

    const latitude = latitudeProvided ? Number(req.body.latitude) : null;
    const longitude = longitudeProvided ? Number(req.body.longitude) : null;

    if (!type || !priority || !nature || !location) {
        return res.status(400).json({
            error: "Incident type, priority, nature, and location are required."
        });
    }

    if (
        latitudeProvided !== longitudeProvided ||
        (latitudeProvided && !validCoordinates(latitude, longitude))
    ) {
        return res.status(400).json({
            error: "Enter valid incident map coordinates."
        });
    }

    const priorityValue = String(priority).trim();
    const cleanType = String(type).trim();
    const cleanNature = String(nature).trim();
    const cleanLocation = String(location).trim();

    const natureCategory = getNatureCategory(cleanType);

    if (
        !INCIDENT_PRIORITIES.includes(priorityValue) ||
        !cleanType ||
        !cleanNature ||
        !cleanLocation ||
        cleanNature.length > 120 ||
        cleanLocation.length > 200 ||
        (natureCategory && !natureCategory.includes(cleanNature))
    ) {
        return res.status(400).json({
            error: "Enter valid incident information and select a valid call nature."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const idResult = await client.query(
            "SELECT nextval(pg_get_serial_sequence('incidents', 'id')) AS id"
        );

        const incidentId = Number(idResult.rows[0].id);
        const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const incidentNumber =
            "LC-" + datePart + "-" + String(incidentId).padStart(6, "0");

        const cleanAgency = agency ? String(agency).trim() : "";

        const details = [
            "Incident Type: " + cleanType,
            municipality ? "Municipality: " + String(municipality).trim() : "",
            cleanAgency ? "Primary Agency: " + cleanAgency : "",
            comments ? "Initial Information: " + String(comments).trim() : ""
        ].filter(Boolean).join("\n");

        const result = await client.query(
            `INSERT INTO incidents (
                id, incident_number, nature, priority, location,
                cross_street, caller_name, caller_phone, details,
                status, created_by, latitude, longitude
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Pending',$10,$11,$12)
            RETURNING id, incident_number, status, created_at,
                      latitude, longitude`,
            [
                incidentId, incidentNumber, cleanNature, priorityValue,
                cleanLocation, crossStreet || null, caller || null,
                phone || null, details || null, req.session.user.id,
                latitude, longitude
            ]
        );

        // Preserve the manually selected primary agency, if supplied.
        if (cleanAgency) {
            await client.query(
                `INSERT INTO incident_agencies (incident_id, agency_id)
                 SELECT $1, id
                 FROM agencies
                 WHERE LOWER(name) = LOWER($2) AND active = TRUE
                 ON CONFLICT DO NOTHING`,
                [incidentId, cleanAgency]
            );
        }

        // Match the incident point against active response boxes.
        const matchedResponseBoxes = await matchIncidentToResponseBoxes(
            client,
            incidentId,
            latitude,
            longitude,
            req.session.user.id
        );

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1,$2,$3,$4)`,
            [
                incidentId,
                req.session.user.id,
                "Incident created",
                "Incident " + incidentNumber +
                    " entered into WebCAD." +
                    (matchedResponseBoxes.length
                        ? " Matched " + matchedResponseBoxes.length +
                          " response box(es)."
                        : " No response boxes matched.")
            ]
        );

        await client.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1,$2,$3)`,
            [req.session.user.id, "Incident created", "Created " + incidentNumber]
        );

        await client.query("COMMIT");

        io.emit("incident-created", {
            id: incidentId,
            incidentNo: incidentNumber,
            matchedResponseBoxes
        });

        res.status(201).json({
            success: true,
            incidentNo: result.rows[0].incident_number,
            incident: result.rows[0],
            matchedResponseBoxes,
            matchedResponseBoxCount: matchedResponseBoxes.length
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Create incident error:", error);
        res.status(500).json({ error: "Unable to create incident." });
    } finally {
        client.release();
    }
});

// INCIDENT QUEUE

app.get("/api/incidents", requireLogin, async (req, res) => {
    try {
        let result;

        if (isCountyRole(req.session.user)) {
            result = await pool.query(
                `SELECT id, incident_number, nature, priority,
                        location, status, created_at, updated_at
                 FROM incidents
                 ORDER BY created_at DESC`
            );
        } else {
            result = await pool.query(
                `SELECT DISTINCT i.id, i.incident_number, i.nature, i.priority,
                        i.location, i.status, i.created_at, i.updated_at
                 FROM incidents i
                 WHERE EXISTS (
                    SELECT 1
                    FROM incident_agencies ia
                    WHERE ia.incident_id = i.id AND ia.agency_id = $1
                 )
                 OR EXISTS (
                    SELECT 1
                    FROM incident_units iu
                    JOIN units un ON un.id = iu.unit_id
                    WHERE iu.incident_id = i.id
                      AND iu.cleared_at IS NULL
                      AND un.agency_id = $1
                 )
                 ORDER BY i.created_at DESC`,
                [req.session.user.agencyId]
            );
        }

        res.json({ success: true, incidents: result.rows });
    } catch (error) {
        console.error("Load incidents error:", error);
        res.status(500).json({ error: "Unable to load incidents." });
    }
});

// INCIDENT DETAILS

app.get("/api/incidents/:id", requireLogin, async (req, res) => {
    const incidentId = validId(req.params.id);

    if (!incidentId) {
        return res.status(400).json({ error: "Invalid incident ID." });
    }

    try {
        const incidentResult = await pool.query(
            `SELECT i.*, u.display_name AS created_by_name
             FROM incidents i
             LEFT JOIN users u ON u.id = i.created_by
             WHERE i.id = $1`,
            [incidentId]
        );

        if (!incidentResult.rowCount) {
            return res.status(404).json({ error: "Incident not found." });
        }

        const allowed = await canViewIncident(
            pool, incidentId, req.session.user
        );

        if (!allowed) {
            return res.status(403).json({
                error: "You do not have access to this incident."
            });
        }

        const historyResult = await pool.query(
            `SELECT h.action, h.details, h.created_at,
                    u.display_name AS user_name
             FROM incident_history h
             LEFT JOIN users u ON u.id = h.user_id
             WHERE h.incident_id = $1
             ORDER BY h.created_at ASC, h.id ASC`,
            [incidentId]
        );

        const notesResult = await pool.query(
            `SELECT n.id, n.note, n.created_at,
                    u.display_name AS user_name
             FROM incident_notes n
             LEFT JOIN users u ON u.id = n.user_id
             WHERE n.incident_id = $1
             ORDER BY n.created_at ASC, n.id ASC`,
            [incidentId]
        );

        const unitsResult = await pool.query(
            `SELECT un.id, un.unit_number, un.unit_type, un.status,
                    un.destination, a.name AS agency_name
             FROM incident_units iu
             JOIN units un ON un.id = iu.unit_id
             JOIN agencies a ON a.id = un.agency_id
             WHERE iu.incident_id = $1 AND iu.cleared_at IS NULL
             ORDER BY un.unit_number`,
            [incidentId]
        );

        const membershipResult = await pool.query(
            `SELECT EXISTS (
                SELECT 1
                FROM incident_units iu
                JOIN unit_members um ON um.unit_id = iu.unit_id
                WHERE iu.incident_id = $1
                  AND iu.cleared_at IS NULL
                  AND um.user_id = $2
            ) AS assigned_member`,
            [incidentId, req.session.user.id]
        );

        res.json({
            success: true,
            incident: incidentResult.rows[0],
            history: historyResult.rows,
            notes: notesResult.rows,
            units: unitsResult.rows,
            permissions: {
                canUpdateStatus: await canManageIncidentStatus(
                    pool, incidentId, req.session.user
                ),
                canAssignUnits: DISPATCH_ROLES.includes(req.session.user.role),
                canEditDetails: DISPATCH_ROLES.includes(req.session.user.role),
                canAddNotes: DISPATCH_ROLES.includes(req.session.user.role),
                assignedMember: membershipResult.rows[0].assigned_member
            }
        });

    } catch (error) {
        console.error("Incident details error:", error);
        res.status(500).json({ error: "Unable to load incident details." });
    }
});

// ADD DISPATCH NOTE TO INCIDENT

app.post("/api/incidents/:id/notes", requireLogin, requireDispatchRole, async (req, res) => {
    const incidentId = validId(req.params.id);
    const note = String(req.body.note || "").trim();

    if (!incidentId || !note || note.length > 2000) {
        return res.status(400).json({
            error: "Enter a valid incident ID and a note of no more than 2,000 characters."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const incidentResult = await client.query(
            `SELECT id, incident_number
             FROM incidents
             WHERE id = $1`,
            [incidentId]
        );

        if (!incidentResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "Incident not found."
            });
        }

        const allowed = await canViewIncident(
            client, incidentId, req.session.user
        );

        if (!allowed) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You do not have access to add notes to this incident."
            });
        }

        const result = await client.query(
            `INSERT INTO incident_notes
                (incident_id, user_id, note)
             VALUES ($1, $2, $3)
             RETURNING id, note, created_at`,
            [incidentId, req.session.user.id, note]
        );

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1, $2, $3, $4)`,
            [
                incidentId,
                req.session.user.id,
                "Dispatch note added",
                "Dispatch note added to incident."
            ]
        );

        await client.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1, $2, $3)`,
            [
                req.session.user.id,
                "Dispatch note added",
                incidentResult.rows[0].incident_number +
                    ": Dispatch note added."
            ]
        );

        await client.query("COMMIT");

        io.emit("incident-updated", { id: incidentId });

        res.status(201).json({
            success: true,
            note: {
                ...result.rows[0],
                user_name: req.session.user.displayName ||
                    req.session.user.display_name ||
                    "Dispatcher"
            }
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Add incident note error:", error);
        res.status(500).json({
            error: "Unable to save dispatch note."
        });
    } finally {
        client.release();
    }
});

// UPDATE INCIDENT NATURE AND PRIORITY

app.patch("/api/incidents/:id/details", requireLogin, requireDispatchRole, async (req, res) => {
    const incidentId = validId(req.params.id);
    const priority = String(req.body.priority || "").trim();
    const nature = String(req.body.nature || "").trim();

    if (!incidentId || !INCIDENT_PRIORITIES.includes(priority) ||
        !nature || nature.length > 120) {
        return res.status(400).json({
            error: "Enter a valid incident ID, priority, and call nature."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const incidentResult = await client.query(
            `SELECT id, incident_number, nature, priority, details
             FROM incidents
             WHERE id = $1
             FOR UPDATE`,
            [incidentId]
        );

        if (!incidentResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Incident not found." });
        }

        const allowed = await canViewIncident(
            client, incidentId, req.session.user
        );

        if (!allowed) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You do not have access to edit this incident."
            });
        }

        const existing = incidentResult.rows[0];
        const typeMatch = String(existing.details || "").match(
            /(?:^|\n)Incident Type:\s*([^\n]+)/i
        );
        const incidentType = typeMatch ? typeMatch[1].trim() : "";
        const natureCategory = getNatureCategory(incidentType);

        if (natureCategory && !natureCategory.includes(nature)) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "The selected call nature does not match this incident type."
            });
        }

        const changes = [];

        if (existing.nature !== nature) {
            changes.push("Nature changed from \"" + existing.nature +
                "\" to \"" + nature + "\"");
        }

        if (existing.priority !== priority) {
            changes.push("Priority changed from \"" + existing.priority +
                "\" to \"" + priority + "\"");
        }

        if (changes.length === 0) {
            await client.query("COMMIT");
            return res.json({
                success: true,
                message: "No changes were needed.",
                incident: existing
            });
        }

        const updated = await client.query(
            `UPDATE incidents
             SET nature = $1, priority = $2, updated_at = NOW()
             WHERE id = $3
             RETURNING id, incident_number, nature, priority, updated_at`,
            [nature, priority, incidentId]
        );

        const historyDetails = changes.join("; ") + ".";

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1,$2,$3,$4)`,
            [
                incidentId,
                req.session.user.id,
                "Incident details changed",
                historyDetails
            ]
        );

        await client.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1,$2,$3)`,
            [
                req.session.user.id,
                "Incident details changed",
                existing.incident_number + ": " + historyDetails
            ]
        );

        await client.query("COMMIT");

        io.emit("incident-updated", updated.rows[0]);

        res.json({
            success: true,
            incident: updated.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Update incident details error:", error);
        res.status(500).json({
            error: "Unable to update incident details."
        });
    } finally {
        client.release();
    }
});

// UPDATE INCIDENT STATUS

app.patch("/api/incidents/:id/status", requireLogin, async (req, res) => {
    const incidentId = validId(req.params.id);
    const newStatus = String(req.body.status || "").trim();

    if (!incidentId || !INCIDENT_STATUSES.includes(newStatus)) {
        return res.status(400).json({ error: "Invalid incident ID or status." });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const allowed = await canManageIncidentStatus(
            client, incidentId, req.session.user
        );

        if (!allowed) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You are not authorized to update this incident."
            });
        }

        const result = await client.query(
            `UPDATE incidents
             SET status = $1, updated_at = NOW()
             WHERE id = $2
             RETURNING id, incident_number, status, updated_at`,
            [newStatus, incidentId]
        );

        if (!result.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Incident not found." });
        }

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1,$2,$3,$4)`,
            [
                incidentId,
                req.session.user.id,
                "Status changed",
                "Incident status changed to " + newStatus + "."
            ]
        );

        await client.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1,$2,$3)`,
            [
                req.session.user.id,
                "Incident status changed",
                result.rows[0].incident_number + " changed to " + newStatus
            ]
        );

        await client.query("COMMIT");
        io.emit("incident-updated", result.rows[0]);

        res.json({ success: true, incident: result.rows[0] });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Update incident status error:", error);
        res.status(500).json({ error: "Unable to update incident status." });
    } finally {
        client.release();
    }
});

// ASSIGN A UNIT TO AN INCIDENT

app.post("/api/incidents/:id/units", requireLogin, requireDispatchRole, async (req, res) => {
    const incidentId = validId(req.params.id);
    const unitId = validId(req.body.unitId);

    if (!incidentId || !unitId) {
        return res.status(400).json({ error: "Valid incident and unit IDs are required." });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const unitResult = await client.query(
            `SELECT id, agency_id, unit_number
             FROM units WHERE id = $1`,
            [unitId]
        );

        if (!unitResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Unit not found." });
        }

        const incidentResult = await client.query(
            "SELECT id FROM incidents WHERE id = $1",
            [incidentId]
        );

        if (!incidentResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Incident not found." });
        }

        const allowed = await canViewIncident(
            client, incidentId, req.session.user
        );

        if (!allowed) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You do not have access to this incident."
            });
        }

        if (req.session.user.role === "agency_admin" &&
            Number(req.session.user.agencyId) !== Number(unitResult.rows[0].agency_id)) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You can only assign units belonging to your agency."
            });
        }

        await client.query(
            `INSERT INTO incident_units (incident_id, unit_id, assigned_at, cleared_at)
             VALUES ($1,$2,NOW(),NULL)
             ON CONFLICT (incident_id, unit_id)
             DO UPDATE SET assigned_at = NOW(), cleared_at = NULL`,
            [incidentId, unitId]
        );

        await client.query(
            `INSERT INTO incident_agencies (incident_id, agency_id)
             VALUES ($1,$2)
             ON CONFLICT DO NOTHING`,
            [incidentId, unitResult.rows[0].agency_id]
        );

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1,$2,$3,$4)`,
            [
                incidentId,
                req.session.user.id,
                "Unit assigned",
                "Unit " + unitResult.rows[0].unit_number + " assigned to incident."
            ]
        );

        await client.query("COMMIT");

        io.emit("incident-updated", { id: incidentId });
        io.emit("unit-updated", { id: unitId });

        res.json({ success: true });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Assign incident unit error:", error);
        res.status(500).json({ error: "Unable to assign unit to incident." });
    } finally {
        client.release();
    }
});

// CLEAR A UNIT FROM AN INCIDENT
// County roles return the unit to Available when it has no other active assignments.

app.delete("/api/incidents/:id/units/:unitId", requireLogin, requireDispatchRole, async (req, res) => {
    const incidentId = validId(req.params.id);
    const unitId = validId(req.params.unitId);

    if (!incidentId || !unitId) {
        return res.status(400).json({
            error: "Valid incident and unit IDs are required."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const incidentResult = await client.query(
            "SELECT id, incident_number FROM incidents WHERE id = $1",
            [incidentId]
        );

        if (!incidentResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Incident not found." });
        }

        const allowed = await canViewIncident(
            client, incidentId, req.session.user
        );

        if (!allowed) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You do not have access to this incident."
            });
        }

        const unitResult = await client.query(
            `SELECT un.id, un.unit_number, un.agency_id
             FROM incident_units iu
             JOIN units un ON un.id = iu.unit_id
             WHERE iu.incident_id = $1
               AND iu.unit_id = $2
               AND iu.cleared_at IS NULL
             FOR UPDATE OF un`,
            [incidentId, unitId]
        );

        if (!unitResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "That unit is not actively assigned to this incident."
            });
        }

        if (
            req.session.user.role === "agency_admin" &&
            Number(req.session.user.agencyId) !==
            Number(unitResult.rows[0].agency_id)
        ) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You can only clear units belonging to your agency."
            });
        }

        const unitNumber = unitResult.rows[0].unit_number;

        await client.query(
            `UPDATE incident_units
             SET cleared_at = NOW()
             WHERE incident_id = $1
               AND unit_id = $2
               AND cleared_at IS NULL`,
            [incidentId, unitId]
        );

        let unitStatusChanged = false;

        if (isCountyRole(req.session.user)) {
            const otherAssignments = await client.query(
                `SELECT EXISTS (
                    SELECT 1
                    FROM incident_units
                    WHERE unit_id = $1
                      AND cleared_at IS NULL
                ) AS still_assigned`,
                [unitId]
            );

            if (!otherAssignments.rows[0].still_assigned) {
                await client.query(
                    `UPDATE units
                     SET status = 'Available',
                         destination = NULL
                     WHERE id = $1`,
                    [unitId]
                );

                unitStatusChanged = true;
            }
        }

        await client.query(
            `INSERT INTO incident_history
                (incident_id, user_id, action, details)
             VALUES ($1,$2,$3,$4)`,
            [
                incidentId,
                req.session.user.id,
                "Unit cleared",
                "Unit " + unitNumber +
                    " cleared from incident."
            ]
        );

        await client.query(
            `INSERT INTO audit_logs (user_id, action, details)
             VALUES ($1,$2,$3)`,
            [
                req.session.user.id,
                "Unit cleared",
                incidentResult.rows[0].incident_number +
                    ": Unit " + unitNumber + " cleared."
            ]
        );

        await client.query("COMMIT");

        io.emit("incident-updated", { id: incidentId });
        io.emit("unit-updated", { id: unitId });

        res.json({
            success: true,
            unitAvailable: unitStatusChanged
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Clear incident unit error:", error);
        res.status(500).json({
            error: "Unable to clear unit from incident."
        });
    } finally {
        client.release();
    }
});

// CREATE UNIT

app.post("/api/units", requireLogin, requireUnitManager, async (req, res) => {
    const unitNumber = String(req.body.unitNumber || "").trim();
    const unitType = String(req.body.unitType || "").trim();
    const agencyId = validId(req.body.agencyId);

    if (!unitNumber || unitNumber.length > 30 ||
        !UNIT_TYPES.includes(unitType) || !agencyId) {
        return res.status(400).json({
            error: "Enter a valid unit number, type, and agency."
        });
    }

    try {
        if (req.session.user.role === "agency_admin" &&
            Number(req.session.user.agencyId) !== agencyId) {
            return res.status(403).json({
                error: "You can only manage units belonging to your agency."
            });
        }

        const agency = await pool.query(
            "SELECT id FROM agencies WHERE id = $1 AND active = TRUE",
            [agencyId]
        );

        if (!agency.rowCount) {
            return res.status(400).json({ error: "Agency not found or inactive." });
        }

        const result = await pool.query(
            `INSERT INTO units (agency_id, unit_number, unit_type, status)
             VALUES ($1,$2,$3,'Available')
             RETURNING id, agency_id, unit_number, unit_type, status`,
            [agencyId, unitNumber, unitType]
        );

        io.emit("unit-updated", result.rows[0]);
        res.status(201).json({ success: true, unit: result.rows[0] });

    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                error: "That unit number already exists for this agency."
            });
        }

        console.error("Create unit error:", error);
        res.status(500).json({ error: "Unable to create unit." });
    }
});

// UNIT BOARD

app.get("/api/units", requireLogin, async (req, res) => {
    try {
        let result;

        if (isCountyRole(req.session.user)) {
            result = await pool.query(
                `SELECT un.id, un.unit_number, un.unit_type, un.status,
                        un.destination, un.agency_id, a.name AS agency_name,
                        EXISTS (
                            SELECT 1 FROM unit_members um
                            WHERE um.unit_id = un.id AND um.user_id = $1
                        ) AS assigned_to_me,
                        (SELECT COUNT(*) FROM unit_members um
                         WHERE um.unit_id = un.id) AS member_count
                 FROM units un
                 JOIN agencies a ON a.id = un.agency_id
                 WHERE a.active = TRUE
                 ORDER BY a.name, un.unit_number`,
                [req.session.user.id]
            );
        } else {
            result = await pool.query(
                `SELECT un.id, un.unit_number, un.unit_type, un.status,
                        un.destination, un.agency_id, a.name AS agency_name,
                        EXISTS (
                            SELECT 1 FROM unit_members um
                            WHERE um.unit_id = un.id AND um.user_id = $2
                        ) AS assigned_to_me,
                        (SELECT COUNT(*) FROM unit_members um
                         WHERE um.unit_id = un.id) AS member_count
                 FROM units un
                 JOIN agencies a ON a.id = un.agency_id
                 WHERE a.active = TRUE AND un.agency_id = $1
                 ORDER BY a.name, un.unit_number`,
                [req.session.user.agencyId, req.session.user.id]
            );
        }

        res.json({
            success: true,
            units: result.rows,
            unitTypes: UNIT_TYPES,
            statuses: UNIT_STATUSES,
            destinations: DESTINATIONS
        });

    } catch (error) {
        console.error("Load units error:", error);
        res.status(500).json({ error: "Unable to load units." });
    }
});

// MEMBER SELF-ASSIGNMENT TO AN AGENCY UNIT

app.post("/api/units/:id/assign-self", requireLogin, async (req, res) => {
    const unitId = validId(req.params.id);
    const user = req.session.user;

    if (!unitId) {
        return res.status(400).json({ error: "Invalid unit ID." });
    }

    if (user.role !== "member" || !user.agencyId) {
        return res.status(403).json({
            error: "Only agency members can self-assign to units."
        });
    }

    try {
        const unit = await pool.query(
            `SELECT id, agency_id, status
             FROM units WHERE id = $1`,
            [unitId]
        );

        if (!unit.rowCount ||
            Number(unit.rows[0].agency_id) !== Number(user.agencyId)) {
            return res.status(403).json({
                error: "You can only assign yourself to a unit in your agency."
            });
        }

        if (["Out of Service", "No Response"].includes(unit.rows[0].status)) {
            return res.status(400).json({
                error: "This unit is not available for member assignment."
            });
        }

        await pool.query(
            `INSERT INTO unit_members (unit_id, user_id)
             VALUES ($1,$2)
             ON CONFLICT (unit_id, user_id) DO NOTHING`,
            [unitId, user.id]
        );

        io.emit("unit-updated", { id: unitId });

        res.json({ success: true, message: "You are assigned to this unit." });

    } catch (error) {
        console.error("Unit self-assignment error:", error);
        res.status(500).json({ error: "Unable to assign you to this unit." });
    }
});

// MEMBER REMOVES THEMSELVES FROM A UNIT

app.delete("/api/units/:id/assign-self", requireLogin, async (req, res) => {
    const unitId = validId(req.params.id);
    const user = req.session.user;

    if (!unitId) {
        return res.status(400).json({ error: "Invalid unit ID." });
    }

    if (user.role !== "member") {
        return res.status(403).json({
            error: "Only agency members can remove their own unit assignment."
        });
    }

    try {
        const result = await pool.query(
            `DELETE FROM unit_members um
             USING units un
             WHERE um.unit_id = un.id
               AND um.unit_id = $1
               AND um.user_id = $2
               AND un.agency_id = $3
             RETURNING um.unit_id`,
            [unitId, user.id, user.agencyId]
        );

        if (!result.rowCount) {
            return res.status(404).json({
                error: "Your assignment to this unit was not found."
            });
        }

        io.emit("unit-updated", { id: unitId });
        res.json({ success: true });

    } catch (error) {
        console.error("Remove unit assignment error:", error);
        res.status(500).json({ error: "Unable to remove unit assignment." });
    }
});

// UPDATE UNIT STATUS AND DESTINATION
// En-Route automatically updates active Pending/Working incidents.

app.patch("/api/units/:id/status", requireLogin, async (req, res) => {
    const unitId = validId(req.params.id);
    const user = req.session.user;
    const status = String(req.body.status || "").trim();
    const destination = req.body.destination
        ? String(req.body.destination).trim()
        : null;

    if (!unitId || !UNIT_STATUSES.includes(status)) {
        return res.status(400).json({ error: "Invalid unit ID or status." });
    }

    if (["Transporting", "Arrived at Location"].includes(status)) {
        if (!destination || !DESTINATIONS.includes(destination)) {
            return res.status(400).json({
                error: "Select a valid destination for this status."
            });
        }
    }

    const savedDestination =
        ["Transporting", "Arrived at Location"].includes(status)
            ? destination
            : null;

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        let result;

        if (isCountyRole(user)) {
            result = await client.query(
                `UPDATE units
                 SET status = $1, destination = $2
                 WHERE id = $3
                 RETURNING id, unit_number, unit_type, status, destination, agency_id`,
                [status, savedDestination, unitId]
            );
        } else if (user.role === "agency_admin") {
            result = await client.query(
                `UPDATE units
                 SET status = $1, destination = $2
                 WHERE id = $3 AND agency_id = $4
                 RETURNING id, unit_number, unit_type, status, destination, agency_id`,
                [status, savedDestination, unitId, user.agencyId]
            );
        } else if (user.role === "member") {
            result = await client.query(
                `UPDATE units un
                 SET status = $1, destination = $2
                 WHERE un.id = $3
                   AND un.agency_id = $4
                   AND EXISTS (
                       SELECT 1 FROM unit_members um
                       WHERE um.unit_id = un.id AND um.user_id = $5
                   )
                 RETURNING un.id, un.unit_number, un.unit_type,
                           un.status, un.destination, un.agency_id`,
                [status, savedDestination, unitId, user.agencyId, user.id]
            );
        } else {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You do not have permission to update unit status."
            });
        }

        if (!result.rowCount) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "Unit not found or you do not have permission to update it."
            });
        }

        const updatedUnit = result.rows[0];
        const updatedIncidents = [];

        if (status === "En-Route") {
            const activeIncidents = await client.query(
                `SELECT i.id, i.incident_number
                 FROM incidents i
                 JOIN incident_units iu ON iu.incident_id = i.id
                 WHERE iu.unit_id = $1
                   AND iu.cleared_at IS NULL
                   AND i.status IN ('Pending', 'Working')
                 FOR UPDATE OF i`,
                [unitId]
            );

            for (const incident of activeIncidents.rows) {
                const updatedIncident = await client.query(
                    `UPDATE incidents
                     SET status = 'En Route',
                         updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, incident_number, status, updated_at`,
                    [incident.id]
                );

                await client.query(
                    `INSERT INTO incident_history
                        (incident_id, user_id, action, details)
                     VALUES ($1,$2,$3,$4)`,
                    [
                        incident.id,
                        user.id,
                        "Status changed",
                        "Unit " + updatedUnit.unit_number +
                            " went En-Route. Incident status automatically changed to En Route."
                    ]
                );

                await client.query(
                    `INSERT INTO audit_logs (user_id, action, details)
                     VALUES ($1,$2,$3)`,
                    [
                        user.id,
                        "Automatic incident status update",
                        incident.incident_number +
                            ": Unit " + updatedUnit.unit_number +
                            " went En-Route."
                    ]
                );

                updatedIncidents.push(updatedIncident.rows[0]);
            }
        }

        await client.query("COMMIT");

        io.emit("unit-updated", updatedUnit);

        for (const incident of updatedIncidents) {
            io.emit("incident-updated", incident);
        }

        res.json({
            success: true,
            unit: updatedUnit,
            updatedIncidents
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Update unit error:", error);
        res.status(500).json({
            error: "Unable to update unit."
        });
    } finally {
        client.release();
    }
});

// AGENCIES

app.get("/api/agencies", requireLogin, async (req, res) => {
    try {
        let result;

        if (isCountyRole(req.session.user)) {
            result = await pool.query(
                `SELECT id, name, agency_type
                 FROM agencies
                 WHERE active = TRUE
                 ORDER BY name`
            );
        } else {
            result = await pool.query(
                `SELECT id, name, agency_type
                 FROM agencies
                 WHERE active = TRUE AND id = $1
                 ORDER BY name`,
                [req.session.user.agencyId]
            );
        }

        res.json({ success: true, agencies: result.rows });

    } catch (error) {
        console.error("Load agencies error:", error);
        res.status(500).json({ error: "Unable to load agencies." });
    }
});

// AGENCY PERSONNEL ROSTER

app.get("/api/agency-personnel", requireLogin, async (req, res) => {
    try {
        let result;

        if (isCountyRole(req.session.user)) {
            result = await pool.query(
                `SELECT u.id, u.display_name, u.username, u.role,
                        u.active, u.agency_id, a.name AS agency_name
                 FROM users u
                 LEFT JOIN agencies a ON a.id = u.agency_id
                 WHERE u.agency_id IS NOT NULL
                 ORDER BY a.name, u.display_name`
            );
        } else {
            if (!req.session.user.agencyId) {
                return res.json({ success: true, personnel: [] });
            }

            result = await pool.query(
                `SELECT u.id, u.display_name, u.username, u.role,
                        u.active, u.agency_id, a.name AS agency_name
                 FROM users u
                 LEFT JOIN agencies a ON a.id = u.agency_id
                 WHERE u.agency_id = $1
                 ORDER BY u.display_name`,
                [req.session.user.agencyId]
            );
        }

        res.json({ success: true, personnel: result.rows });

    } catch (error) {
        console.error("Load agency personnel error:", error);
        res.status(500).json({ error: "Unable to load agency personnel." });
    }
});

// HEALTH CHECK

app.get("/api/health", (req, res) => {
    res.json({
        online: true,
        system: "Lancaster County WebCAD",
        version: "1.7.0"
    });
});

// STATIC FILES

app.use(express.static(path.join(__dirname, "public")));

io.on("connection", (socket) => {
    console.log("A user connected:", socket.id);

    socket.on("disconnect", () => {
        console.log("A user disconnected:", socket.id);
    });
});

// DATABASE SETUP AND SERVER START

async function startServer() {
    try {
        await pool.query(
            "ALTER TABLE units ADD COLUMN IF NOT EXISTS destination TEXT"
        );

        // Ensure incident coordinate columns exist.
        await pool.query(
            "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION"
        );

        await pool.query(
            "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION"
        );

        await pool.query(`
            CREATE TABLE IF NOT EXISTS unit_members (
                unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                assigned_at TIMESTAMPTZ DEFAULT NOW(),
                PRIMARY KEY (unit_id, user_id)
            )
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_unit_members_user
            ON unit_members(user_id)
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_incident_units_unit
            ON incident_units(unit_id)
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS incident_agencies (
                incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
                agency_id INTEGER NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
                PRIMARY KEY (incident_id, agency_id)
            )
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS incident_notes (
                id SERIAL PRIMARY KEY,
                incident_id INTEGER NOT NULL
                    REFERENCES incidents(id) ON DELETE CASCADE,
                user_id INTEGER
                    REFERENCES users(id) ON DELETE SET NULL,
                note TEXT NOT NULL,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_incident_notes_incident
            ON incident_notes(incident_id, created_at)
        `);

        const PORT = process.env.PORT || 3000;

        server.listen(PORT, () => {
            console.log("------------------------------------");
            console.log(" LANCASTER COUNTY WEBCAD");
            console.log("------------------------------------");
            console.log(`Server running at http://localhost:${PORT}`);
            console.log("Simulation environment");
        });

    } catch (error) {
        console.error("Database setup error:", error);
        process.exit(1);
    }
}

startServer();
