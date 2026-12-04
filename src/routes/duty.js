'use strict';
/**
 * Duty Board: the camp's Manpower staff, so a roster can pick its people from Manpower and show
 * their vacations and departures (read only; see domain/manpower-people.js for what is shared).
 *
 * Operators and Admins of Duty Board get the whole list (they add people from it).
 * Viewers only get the people already on the rosters they can see.
 */
const { UserError } = require('../domain/apps/common');
const Camps = require('../domain/camps');
const Dining = require('../domain/dining');
const { peopleOf } = require('../domain/manpower-people');
const { campFor } = require('./apps');

function register(router, { apps, documents, now = () => new Date() }) {
  const duty = apps.get('duty');
  const manpower = apps.get('manpower');

  router.get('/api/duty/people', async ctx => {
    const role = ctx.user.apps[duty.id];
    if (!role) throw new UserError('You do not have access to Duty Board.', 403);
    const { campId, key } = campFor(ctx, duty);
    const today = Dining.localParts(now()).day; // camp time
    const mpKey = Camps.docKey(manpower.id, campId);
    const mpDoc = documents.has(mpKey) ? documents.get(mpKey).doc : null;
    if (!mpDoc) return ctx.json(200, { today, manpower: false, people: [] });

    let only = null;
    if (role === 'viewer') {
      only = new Set();
      const dutyDoc = documents.has(key) ? duty.filterDoc(documents.get(key).doc, role, ctx.user) : null;
      for (const d of (dutyDoc && Array.isArray(dutyDoc.depts) ? dutyDoc.depts : [])) {
        for (const s of (d && Array.isArray(d.staff) ? d.staff : [])) if (s && s.empNo) only.add(String(s.empNo).trim());
      }
    }
    ctx.json(200, { today, manpower: true, people: peopleOf(manpower.staffOf(mpDoc), today, only) });
  });
}

module.exports = { register };
