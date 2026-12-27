// A higher rank manages every lower rank. Nobody manages an equal or higher rank.
const RANK = { super_admin: 4, manager: 3, sub_manager: 2, worker: 1 };

// Who may add (or change someone to) which role. No one can add a super admin.
const CAN_ADD = {
  super_admin: ['manager', 'sub_manager', 'worker'],
  manager: ['sub_manager', 'worker'],
  sub_manager: [],
  worker: [],
};

const outranks = (a, b) => RANK[a.role] > RANK[b.role];
const rolesBelow = (role) => Object.keys(RANK).filter((r) => RANK[r] < RANK[role]);

module.exports = { ROLES: Object.keys(RANK), CAN_ADD, outranks, rolesBelow };
