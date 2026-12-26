(function () {
  var KEY = "molecule-spike-db-v1";
  var store = null;
  try {
    store = JSON.parse(localStorage.getItem(KEY) || "null");
  } catch (e) {
    store = null;
  }

  function nowMinusMinutes(minutes) {
    return new Date(Date.now() - minutes * 60000).toISOString();
  }

  function seed() {
    return {
      polls: [
        {
          id: "seed_poll_lunch",
          created_at: nowMinusMinutes(18),
          question: "Where should the team lunch be?",
          options: JSON.stringify(["Pizza", "Sushi", "Tacos", "Salad"]),
          votes: JSON.stringify([4, 3, 2, 1]),
          total_votes: 10,
        },
        {
          id: "seed_poll_sync",
          created_at: nowMinusMinutes(73),
          question: "Which day works best for the next team sync?",
          options: JSON.stringify(["Monday", "Wednesday", "Friday"]),
          votes: JSON.stringify([2, 5, 1]),
          total_votes: 8,
        },
        {
          id: "seed_poll_feature",
          created_at: nowMinusMinutes(240),
          question: "Which feature should we build next?",
          options: JSON.stringify(["Dark mode", "Export CSV", "Comments"]),
          votes: JSON.stringify([6, 2, 3]),
          total_votes: 11,
        },
      ],
    };
  }

  if (!store) {
    store = seed();
    localStorage.setItem(KEY, JSON.stringify(store));
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(store));
  }

  function tableRows(table) {
    if (!store[table]) store[table] = [];
    return store[table];
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function newId() {
    if (window.crypto && window.crypto.randomUUID) return "row_" + window.crypto.randomUUID();
    return "row_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2);
  }

  function matches(row, where) {
    if (!where) return true;
    return Object.keys(where).every(function (key) {
      return row[key] === where[key];
    });
  }

  var db = {
    list: async function (table, options) {
      options = options || {};
      var rows = clone(tableRows(table)).filter(function (row) {
        return matches(row, options.where);
      });
      if (options.order) {
        var entries = Object.entries(options.order);
        if (entries.length) {
          var field = entries[0][0];
          var dir = entries[0][1] === "desc" ? -1 : 1;
          rows.sort(function (a, b) {
            if (a[field] === b[field]) return 0;
            return (a[field] < b[field] ? -1 : 1) * dir;
          });
        }
      }
      if (typeof options.limit === "number") rows = rows.slice(0, options.limit);
      return rows;
    },

    get: async function (table, id) {
      var row = tableRows(table).find(function (item) {
        return item.id === id;
      });
      return row ? clone(row) : null;
    },

    insert: async function (table, values) {
      var rows = tableRows(table);
      var row = Object.assign({}, clone(values), {
        id: newId(),
        created_at: new Date().toISOString(),
      });
      rows.push(row);
      save();
      return clone(row);
    },

    update: async function (table, id, patch) {
      var rows = tableRows(table);
      var row = rows.find(function (item) {
        return item.id === id;
      });
      if (!row) throw new Error("Row not found: " + table + "/" + id);
      Object.assign(row, clone(patch), { id: row.id, created_at: row.created_at });
      save();
      return clone(row);
    },

    delete: async function (table, id) {
      var rows = tableRows(table);
      var index = rows.findIndex(function (item) {
        return item.id === id;
      });
      if (index === -1) throw new Error("Row not found: " + table + "/" + id);
      rows.splice(index, 1);
      save();
      return true;
    },

    count: async function (table, options) {
      return (await db.list(table, options)).length;
    },
  };

  window.Molecule = { db: db, __spike: true };
})();
