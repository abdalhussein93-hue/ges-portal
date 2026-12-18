'use strict';
/** The steps of Menu Costing (see services/menu-cost.js). Its own data uses the normal /api/apps/menucost/... routes. */
const { UserError } = require('../domain/apps/common');
const { campFor } = require('./apps');

const SMALL = 4 * 1024, RECIPE = 64 * 1024, LINKS = 256 * 1024, IMPORT = 8 * 1024 * 1024;

function register(router, { apps, menuCost }) {
  /** Only people with a role in Menu Costing see costs and prices. */
  const access = (ctx, roles) => {
    const role = ctx.user.apps.menucost;
    if (!role) throw new UserError('You do not have access to this app.', 403);
    if (!roles.includes(role)) throw new UserError('Your role in Menu Costing does not allow this.', 403);
    campFor(ctx, apps.get('menucost'));
    return role;
  };
  const EDIT = ['chef', 'admin'], ADMIN = ['admin'];
  const step = (path, roles, limit, run) => router.post(`/api/menucost/${path}`, async ctx => {
    const role = access(ctx, roles), body = await ctx.body(limit);
    ctx.json(200, await run(ctx.user, body && typeof body === 'object' ? body : {}, role));
  });

  router.get('/api/menucost/sources', async ctx => {
    access(ctx, EDIT);
    ctx.json(200, menuCost.forPage(ctx.url.searchParams.get('have')));
  });
  router.get('/api/menucost/week', async ctx => {
    access(ctx, EDIT);
    const q = ctx.url.searchParams;
    ctx.json(200, menuCost.menuWeek({ menu: q.get('menu'), start: q.get('start') }));
  });

  router.get('/api/menucost/check', async ctx => {
    access(ctx, EDIT);
    const q = ctx.url.searchParams;
    ctx.json(200, menuCost.check({ from: q.get('from'), to: q.get('to'), source: q.get('source') }));
  });

  step('calibrate', ADMIN, SMALL * 16, (user, body) => menuCost.calibrate(user, body));
  step('recipe', EDIT, RECIPE, (user, body) => menuCost.saveRecipe(user, body));
  step('send', EDIT, SMALL, (user, body) => menuCost.send(user, body));
  step('recall', EDIT, SMALL, (user, body) => menuCost.recall(user, body));
  step('discard', EDIT, SMALL, (user, body) => menuCost.discard(user, body));
  step('material', EDIT, SMALL, (user, body, role) => {
    if (body.id && role !== 'admin') throw new UserError('Only an Admin changes a material. You can add a new one.', 403);
    return menuCost.saveMaterial(user, role, body);
  });
  step('download', EDIT, SMALL, (user, body) => menuCost.recordDownload(user, body));
  step('decide', ADMIN, 16 * 1024, (user, body) => menuCost.decide(user, body));
  step('recipe-off', ADMIN, SMALL, (user, body) => menuCost.switchOff(user, body));
  step('link', ADMIN, LINKS, (user, body) => menuCost.linkMaterials(user, body));
  step('dish', ADMIN, LINKS, (user, body) => menuCost.linkDishes(user, body));
  step('share', ADMIN, LINKS, (user, body) => menuCost.setShares(user, body));
  step('people', ADMIN, SMALL, (user, body) => menuCost.setPeople(user, body));
  step('import', ADMIN, IMPORT, (user, body) => menuCost.importOld(user, body));
  step('import-recipes', ADMIN, IMPORT, (user, body) => menuCost.importRecipes(user, body));
  step('replace-recipes', ADMIN, IMPORT, (user, body) => menuCost.replaceRecipes(user, body));
  step('info', EDIT, RECIPE, (user, body) => menuCost.saveInfo(user, body));
  step('guide', ADMIN, RECIPE, (user, body) => menuCost.saveGuide(user, body));
  step('delete', ADMIN, LINKS, (user, body) => menuCost.remove(user, body));
}

module.exports = { register };
