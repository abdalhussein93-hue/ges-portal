'use strict';
/** The steps of Assets (see services/assets.js). Its data is read with the normal /api/apps/assets/... routes. */
const { UserError } = require('../domain/apps/common');
const { campFor } = require('./apps');

const SMALL = 8 * 1024, ITEM = 32 * 1024, MOVES = 128 * 1024, IMPORT = 16 * 1024 * 1024;

function register(router, { apps, assets }) {
  const access = (ctx, roles) => {
    const role = ctx.user.apps.assets;
    if (!role) throw new UserError('You do not have access to this app.', 403);
    if (!roles.includes(role)) throw new UserError('Your role in Assets does not allow this.', 403);
    campFor(ctx, apps.get('assets'));
    return role;
  };
  const EDIT = ['operator', 'admin'], ADMIN = ['admin'];
  const step = (path, roles, limit, run) => router.post(`/api/assets/${path}`, async ctx => {
    const role = access(ctx, roles), body = await ctx.body(limit);
    ctx.json(200, await run(ctx.user, body && typeof body === 'object' ? body : {}, role));
  });

  step('item', EDIT, ITEM, (user, body, role) => assets.saveItem(user, role, body));
  step('moves', EDIT, MOVES, (user, body) => assets.addMoves(user, body));
  step('retire', ADMIN, SMALL, (user, body) => assets.retireItem(user, body));
  step('cancel', ADMIN, SMALL, (user, body) => assets.cancelMove(user, body));
  step('list', ADMIN, SMALL, (user, body) => assets.saveList(user, body));
  step('site', ADMIN, SMALL, (user, body) => assets.saveSite(user, body));
  step('words', ADMIN, SMALL, (user, body) => assets.saveWords(user, body));
  step('import', ADMIN, IMPORT, (user, body) => assets.importRegister(user, body));
  step('count-open', ADMIN, SMALL, (user, body) => assets.openCount(user, body));
  step('count-line', EDIT, SMALL, (user, body) => assets.countLine(user, body));
  step('count-close', ADMIN, SMALL, (user, body) => assets.closeCount(user, body));
  step('count-cancel', ADMIN, SMALL, (user, body) => assets.cancelCount(user, body));
}

module.exports = { register };
