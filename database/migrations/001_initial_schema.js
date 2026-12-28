const fs = require("fs");
const path = require("path");

module.exports = {
  name: "initial_normalized_schema",
  up(db) {
    const sqlPath = path.join(__dirname, "..", "schema", "001_full_schema.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    db.exec(sql);
  },
};
