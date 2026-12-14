'use strict';
/** The steps of Parcel Orders (see services/parcel.js). Every address takes ?camp=<id>. */
const { UserError } = require('../domain/apps/common');
const { campFor } = require('./apps');

const SMALL = 4 * 1024, ORDERS = 512 * 1024;

function register(router, { apps, parcel }) {
  const access = (ctx, roles) => {
    const role = ctx.user.apps.parcel;
    if (!role) throw new UserError('You do not have access to this app.', 403);
    if (!roles.includes(role)) throw new UserError('Your role in Parcel Orders does not allow this.', 403);
    return { role, campId: campFor(ctx, apps.get('parcel')).campId };
  };
  const ALL = ['viewer', 'operator', 'admin'], EDIT = ['operator', 'admin'], ADMIN = ['admin'];
  const read = (path, roles, run) => router.get(`/api/parcel/${path}`, async ctx => {
    const { role, campId } = access(ctx, roles);
    ctx.json(200, await run(campId, ctx.url.searchParams, role));
  });
  const step = (path, roles, limit, run) => router.post(`/api/parcel/${path}`, async ctx => {
    const { role, campId } = access(ctx, roles), body = await ctx.body(limit);
    ctx.json(200, await run(campId, ctx.user, body && typeof body === 'object' ? body : {}, role));
  });

  read('day', ALL, (campId, q, role) => parcel.day(campId, role, q.get('day')));
  read('month', ALL, (campId, q) => parcel.month(campId, q.get('month')));
  read('names', ADMIN, campId => parcel.names(campId));

  step('orders', EDIT, ORDERS, (campId, user, body, role) => parcel.saveOrders(campId, user, role, body));
  step('download', ALL, SMALL, (campId, user, body) => parcel.recordDownload(campId, user, body));
  step('links', ADMIN, ORDERS, (campId, user, body) => parcel.linkNames(campId, user, body));
  step('halls', ADMIN, SMALL, (campId, user, body) => parcel.setHalls(campId, user, body));
  step('recount', ADMIN, SMALL, (campId, user, body) => parcel.countAgain(campId, user, body));
}

module.exports = { register };
