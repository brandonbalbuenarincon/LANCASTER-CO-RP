
BEGIN;

-- Store agency response areas as GeoJSON boundaries.
CREATE TABLE IF NOT EXISTS response_boxes (
    id SERIAL PRIMARY KEY,
    agency_id INTEGER NOT NULL
        REFERENCES agencies(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    boundary_geojson JSONB NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (agency_id, name),
    CHECK (jsonb_typeof(boundary_geojson) = 'object')
);

-- Connect primary and backup units to response boxes.
CREATE TABLE IF NOT EXISTS response_box_units (
    box_id INTEGER NOT NULL
        REFERENCES response_boxes(id) ON DELETE CASCADE,
    unit_id INTEGER NOT NULL
        REFERENCES units(id) ON DELETE CASCADE,
    assignment_type VARCHAR(10) NOT NULL DEFAULT 'backup',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (box_id, unit_id),
    CHECK (assignment_type IN ('primary', 'backup')),
    CHECK (sort_order >= 0)
);

-- Save the coordinates of fictional incidents.
ALTER TABLE incidents
    ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;

ALTER TABLE incidents
    ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

-- An incident can match separate Fire, EMS, and Police boxes.
CREATE TABLE IF NOT EXISTS incident_response_boxes (
    incident_id INTEGER NOT NULL
        REFERENCES incidents(id) ON DELETE CASCADE,
    response_box_id INTEGER NOT NULL
        REFERENCES response_boxes(id) ON DELETE CASCADE,
    matched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    matched_by INTEGER REFERENCES users(id) ON DELETE SET NULL,

    PRIMARY KEY (incident_id, response_box_id)
);

CREATE INDEX IF NOT EXISTS idx_response_boxes_agency
    ON response_boxes(agency_id);

CREATE INDEX IF NOT EXISTS idx_response_box_units_unit
    ON response_box_units(unit_id);

CREATE INDEX IF NOT EXISTS idx_incidents_coordinates
    ON incidents(latitude, longitude);

CREATE INDEX IF NOT EXISTS idx_incident_response_boxes_box
    ON incident_response_boxes(response_box_id);

COMMIT;
