
require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

const agencies = {
  "Fire": [
    "BART TWP FD",
    "BIRD-IN-HAND FD",
    "BLUE ROCK FD",
    "BOWMANSVILLE FD",
    "BRECKNOCK FD",
    "AKRON FD",
    "ANNVILLE CLEONA FD",
    "AVONDALE FD",
    "BAINBRIDGE FD",
    "BAREVILLE FD",
    "CAMPBELLTOWN FD",
    "CHRISTIANA BOROUGH EMERGENCY MANAGEMENT AGENCY",
    "CHRISTIANA FD",
    "COCALICO AREA FD",
    "COCHRANVILLE FD",
    "BRICKERVILLE FD",
    "BRUNNERVILLE FD",
    "BUNKER HILL FD",
    "BUREAU OF FORESTRY DISTRICT 17",
    "CAERNARVON FD",
    "DARLINGTON FD",
    "DELTA-CARDIFF FD",
    "DENVER FD",
    "DOVER TWP FD",
    "DURLACH MOUNT AIRY FD",
    "COLONIAL PARK FD",
    "COLUMBIA BOROUGH FD",
    "CONESTOGA FD",
    "CORNWALL FD",
    "CRALEY FD",
    "EAST HEMPFIELD TWP FD",
    "EAST PETERSBURG FD",
    "ELIZABETHTOWN FD",
    "EPHRATA FD",
    "FIVEPOINTVILLE FD",
    "GAP FD",
    "GARDEN SPOT FD",
    "GEIGERTOWN FD",
    "GLENMOORE FD",
    "FARMERSVILLE FD",
    "HUMMELSTOWN FD",
    "INTERCOURSE FD",
    "KENNETT SQUARE FD",
    "KEYSTONE VALLEY FD",
    "LAFAYETTE FD",
    "HARRISBURG INTERNATIONAL AIRPORT",
    "HELLAM FD",
    "HEMPFIELD FD",
    "HERSHEY FD",
    "HONEY BROOK FD",
    "LANCASTER COUNTY PUBLIC SAFETY - FIRE",
    "LANCASTER COUNTY-WIDE SPECIAL OPERATIONS - USAR",
    "LANCASTER TWP FD",
    "LAWN FD",
    "LEACOCK TOWNSHIP EMERGENCY MANAGEMENT AGENCY",
    "LAKE CLARKE RESCUE",
    "LAMPETER FD",
    "LANCASTER AIRPORT AUTHORITY FD",
    "LANCASTER CITY FD",
    "LANCASTER COUNTY DPS SPECIAL OPERATIONS - ANIMAL RESPONSE TEAM",
    "LOWER SWATARA FD",
    "MANHEIM FD",
    "MANHEIM TWP FD",
    "MARIETTA FD",
    "MARTINDALE FD",
    "LEBANON COUNTY DEPARTMENT OF EMERGENCY SERVICES",
    "LINCOLN FD",
    "LITITZ FD",
    "LONDONDERRY TWP FD",
    "LONGWOOD FD",
    "MASTERSONVILLE FD",
    "MAYTOWN FD",
    "MIDDLE CREEK SAR",
    "MIDDLETOWN FD",
    "MOUNT JOY FD",
    "MOUNT WOLF FD",
    "MOUNTVILLE FD",
    "NEVERSINK FD",
    "NEW BRIDGEVILLE FD",
    "MOUNT GRETNA FD",
    "PA CANINE SAR (PACSAR)",
    "PARADISE FD",
    "PAXTONIA FD",
    "PENRYN FD",
    "PEQUEA VALLEY FD",
    "NEW DANVILLE FD",
    "NEWMANSTOWN FD",
    "NORTH EAST FD",
    "NORTHERN LANCASTER COUNTY FOREST FIRE COMPANY",
    "OXFORD FD",
    "REFTON FD",
    "REINHOLDS FD",
    "RHEEMS FD",
    "RICHLAND FD",
    "RISING SUN FD",
    "PO-MAR-LIN FD",
    "PSP FIRE MARSHAL DIVISION",
    "QUARRYVILLE FD",
    "QUENTIN FD",
    "RAWLINSVILLE FD",
    "SADSBURYVILLE FD",
    "SCHAEFFERSTOWN FD",
    "SCHOENECK FD",
    "SMOKESTOWN FD",
    "SOUTH LEBANON FD",
    "ROBERT FULTON FD",
    "ROHRERSTOWN FD",
    "RONKS FD",
    "ROTHSVILLE FD",
    "RURAL SECURITY FD",
    "SOUTHERN AREA FIRE & RESCUE",
    "STEELTON FD",
    "STEVENS FD",
    "STRASBURG FD",
    "SWATARA TWP FD",
    "TWIN VALLEY FD",
    "UPPER LEACOCK FD",
    "WAGONTOWN FD",
    "WARWICK ESC",
    "WATER WITCH FD (PORT DEPOSIT)",
    "WEAVERLAND VALLEY FD",
    "WEST EARL FD",
    "WEST GROVE FD",
    "WEST HEMPFIELD FD",
    "WEST WILLOW FD",
    "WHITE HORSE FD",
    "WILLOW STREET FD",
    "WITMER FD",
    "WRIGHTSVILLE FD",
    "X LANCASTER COUNTY HAZ MAT",
    "LEBANON COUNTY HAZMAT"
  ],

  "EMS": [
    "Ephrata Ambulance",
    "Wellspan EMS",
    "Lancaster EMS (LEMSA)",
    "Reinholds Ambulance",
    "Reamstown Ambulance",
    "Rothsville Ambulance",
    "Fivepointville Ambulance",
    "New Holland Ambulance",
    "Pequea Valley EMS",
    "Christiana Ambulance",
    "White Horse Ambulance",
    "Franklin & Marshall College QRS",
    "Penn State Life Lion EMS",
    "Manheim Twp. Ambulance",
    "Code 3 EMS",
    "Warwick Ambulance",
    "Municipal Emergency Services Authority (MESA)",
    "Wakefield Ambulance",
    "Elverson Honey Brook Emergency Medical Services",
    "Oxford Fire Ambulance",
    "First Aid & Safety Patrol",
    "Community Life Team",
    "Southern York County EMS",
    "Chester Medic 90",
    "Cecil County MD EMS",
    "Schaefferstown EMS",
    "PENN MED LGH"
  ],

  "Law Enforcement": [
    "AMTRAK POLICE DEPARTMENT",
    "BLUEPRINTS AGENCY",
    "NORTHERN LANCASTER COUNTY REGIONAL POLICE DEPARTMENT",
    "NORTHWEST REGIONAL POLICE DEPARTMENT",
    "ON CALL",
    "PA FISH AND BOAT COMMISSION SE OFFICE",
    "MANHEIM TOWNSHIP POLICE DEPARTMENT",
    "MANOR TOWNSHIP POLICE DEPARTMENT",
    "MILLERSVILLE BOROUGH POLICE DEPARTMENT",
    "MILLERSVILLE UNIVERSITY POLICE DEPARTMENT",
    "MOUNT JOY BOROUGH POLICE DEPARTMENT",
    "NEW HOLLAND POLICE DEPARTMENT",
    "LANCASTER COUNTY PARK RANGERS",
    "LANCASTER COUNTY PUBLIC SAFETY - POLICE",
    "LANCASTER COUNTY SHERIFF",
    "LANCASTER TOWNSHIP POLICE DEPARTMENT",
    "LITITZ BOROUGH POLICE DEPARTMENT",
    "MANHEIM BOROUGH POLICE DEPARTMENT",
    "LANC CO OFFICES",
    "LANCASTER CITY POLICE DEPARTMENT",
    "LANCASTER COUNTY ADULT PROBATION AND PAROLE",
    "LANCASTER COUNTY CONSTABLES",
    "LANCASTER COUNTY CORONER",
    "LANCASTER COUNTY EMA",
    "EAST LAMPETER TOWNSHIP POLICE DEPARTMENT",
    "ELIZABETHTOWN BOROUGH POLICE DEPARTMENT",
    "ELIZABETHTOWN SCHOOL DISTRICT SECURITY",
    "EPHRATA POLICE DEPARTMENT",
    "FRANKLIN AND MARSHALL COLLEGE POLICE",
    "IU 13 SAFETY AND SECURITY",
    "CHRISTIANA BOROUGH POLICE DEPARTMENT",
    "COLUMBIA BOROUGH POLICE DEPARTMENT",
    "DEPARTMENT OF CONSERVATION AND NATURAL RESOURCES",
    "EAST COCALICO TOWNSHIP POLICE DEPARTMENT",
    "EAST EARL TOWNSHIP POLICE DEPARTMENT",
    "EAST HEMPFIELD TOWNSHIP POLICE DEPARTMENT",
    "PEQUEA TOWNSHIP POLICE DEPARTMENT",
    "PSP HELICOPTER",
    "PSP LANCASTER",
    "PSP TURNPIKE DIVISION",
    "QUARRYVILLE BOROUGH POLICE DEPARTMENT",
    "STRASBURG BOROUGH POLICE DEPARTMENT",
    "SUSQUEHANNA REGIONAL POLICE DEPARTMENT",
    "WARWICK SCHOOL DISTRICT SECURITY",
    "WEST EARL TOWNSHIP POLICE DEPARTMENT",
    "WEST HEMPFIELD TOWNSHIP POLICE DEPARTMENT",
    "WEST LAMPETER TOWNSHIP POLICE DEPARTMENT"
  ],

  "Emergency Management": [
    "Lancaster County EMA",
    "Lancaster County SERT",
    "Municipal EMA",
    "State EMA"
  ],

  "Special Response": [
    "RESCUE TASK FORCE-36",
    "FOAM TASK FORCE-36",
    "COLLAPSE TASK FORCE-36"
  ]
};

async function importAgencies() {
  const client = await pool.connect();

  let added = 0;
  let skipped = 0;

  try {
    await client.query("BEGIN");

    for (const [category, names] of Object.entries(agencies)) {
      for (const name of names) {
        const result = await client.query(
          `INSERT INTO agencies (name, agency_type, active)
           SELECT $1::text, $2::text, TRUE
           WHERE NOT EXISTS (
             SELECT 1
             FROM agencies
             WHERE LOWER(name) = LOWER($1::text)
           )
           RETURNING id`,
          [name.trim(), category]
        );

        if (result.rowCount > 0) {
          added++;
          console.log("ADDED:", name, "-", category);
        } else {
          skipped++;
          console.log("SKIPPED:", name);
        }
      }
    }

    await client.query("COMMIT");

    console.log("\n================================");
    console.log("AGENCY IMPORT COMPLETE");
    console.log("================================");
    console.log("Added:", added);
    console.log("Skipped:", skipped);
    console.log("Total processed:", added + skipped);

  } catch (error) {
    await client.query("ROLLBACK");
    console.error("\nIMPORT FAILED:", error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

importAgencies();
