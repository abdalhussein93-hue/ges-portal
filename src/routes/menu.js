'use strict';
/** The steps of the weekly menus (see services/menu.js). Reading uses the normal /api/apps/menu/... routes. */
const { UserError } = require('../domain/apps/common');
const { campFor } = require('./apps');

const SMALL = 4 * 1024, WEEK = 512 * 1024, IMPORT = 8 * 1024 * 1024;

function register(router, { apps, menu }) {
  /** @param {string[]} roles  who may do this step */
  const step = (path, roles, limit, run) => router.post(`/api/menu/${path}`, async ctx => {
    const role = ctx.user.apps.menu;
    if (!role) throw new UserError('You do not have access to this app.', 403);
    if (!roles.includes(role)) throw new UserError('Your role in the Menu system does not allow this.', 403);
    campFor(ctx, apps.get('menu'));
    const body = await ctx.body(limit);
    ctx.json(200, await run(ctx.user, body && typeof body === 'object' ? body : {}, role));
  });
  const EDIT = ['chef', 'admin'], ADMIN = ['admin'];

  step('draft', EDIT, WEEK, (user, body, role) => menu.saveDraft(user, role, body));
  step('send', EDIT, SMALL, (user, body) => menu.send(user, body));
  step('recall', EDIT, SMALL, (user, body) => menu.recall(user, body));
  step('discard', EDIT, SMALL, (user, body) => menu.discard(user, body));
  step('month', EDIT, SMALL, (user, body) => menu.addMonth(user, body));
  step('decide', ADMIN, 16 * 1024, (user, body) => menu.decide(user, body));
  step('main', ADMIN, SMALL, (user, body) => menu.setMain(user, body));
  step('import', ADMIN, IMPORT, (user, body) => menu.importWeeks(user, body));
  step('dish', ADMIN, SMALL, (user, body) => menu.renameDish(user, body));
  step('dish-merge', ADMIN, SMALL, (user, body) => menu.mergeDish(user, body));
  step('dish-split', ADMIN, SMALL, (user, body) => menu.splitDish(user, body));
  step('dish-apart', ADMIN, SMALL, (user, body) => menu.keepApart(user, body));
}

module.exports = { register };
