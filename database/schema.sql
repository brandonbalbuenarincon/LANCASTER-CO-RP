
CREATE TABLE IF NOT EXISTS agencies (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL UNIQUE,
    agency_type VARCHAR(40) NOT NULL,
    active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(40) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    role VARCHAR(30) NOT NULL DEFAULT 'member',
    agency_id INTEGER REFERENCES agencies(id),
    active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS units (
    id SERIAL PRIMARY KEY,
    agency_id INTEGER NOT NULL REFERENCES agencies(id),
    unit_number VARCHAR(30) NOT NULL,
    unit_type VARCHAR(40) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'Available',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (agency_id, unit_number)
);

CREATE TABLE IF NOT EXISTS incidents (
    id SERIAL PRIMARY KEY,
    incident_number VARCHAR(30) UNIQUE NOT NULL,
    nature VARCHAR(120) NOT NULL,
    priority VARCHAR(20) NOT NULL DEFAULT 'Routine',
    location TEXT NOT NULL,
    cross_street TEXT,
    caller_name VARCHAR(120),
    caller_phone VARCHAR(40),
    details TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'Pending',
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS incident_units (
    incident_id INTEGER REFERENCES incidents(id),
    unit_id INTEGER REFERENCES units(id),
    assigned_at TIMESTAMPTZ DEFAULT NOW(),
    cleared_at TIMESTAMPTZ,
    PRIMARY KEY (incident_id, unit_id)
);

CREATE TABLE IF NOT EXISTS incident_history (
    id SERIAL PRIMARY KEY,
    incident_id INTEGER NOT NULL REFERENCES incidents(id),
    user_id INTEGER REFERENCES users(id),
    action VARCHAR(120) NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    action VARCHAR(120) NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
