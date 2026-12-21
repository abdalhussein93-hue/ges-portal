'use strict';
/**
 * Room Finder (see services/rooms.js).
 *
 * Signed in (the /rooms/ page):
 *   GET  /api/rooms/view?camp=      the map: rooms (block and number only), landmarks, picture size
 *   GET  /api/rooms/rooms?camp=     the rooms of the camp in Camp Management (block, number, category; no people)
 *   GET  /api/rooms/map?camp=&v=    the layout picture
 *   PUT  /api/rooms/map?camp=&fileName=   a new layout picture (Admin)
 *   GET  /api/rooms/part?camp=&v=&name=   a phone copy of the picture (see Rooms.mapParts)
 *   PUT  /api/rooms/part?camp=&v=&name=   one phone copy, made in the Admin's browser (Admin)
 *   POST /api/rooms/<step>?camp=    place, unplace, mark, unmark, path, unpath (Editor, Admin),
 *                                   scale, open, home, parts, geo (Admin)
 *
 * Without signing in (/find/<camp>/, only while the Admin keeps the search open):
 *   GET  /find/<camp>/              the search page (its files: /find-files/...)
 *   GET  /api/find/<camp>           the map as above
 *   GET  /api/find/<camp>/map?v=    the layout picture
 *   GET  /api/find/<camp>/part/<name>?v=   a phone copy of it
 * Nothing here says who lives in a room.
 */
const path = require('path');
const Rooms = require('../domain/rooms');
const { UserError } = require('../domain/apps/common');
const { campFor } = require('./apps');

const SMALL = 8 * 1024;
const CAMP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

function register(router, { apps, rooms, config, staticFiles }) {
  const app = apps.get('rooms');
  const access = (ctx, roles) => {
    const role = ctx.user.apps.rooms;
    if (!role) throw new UserError('You do not have access to this app.', 403);
    if (roles && !roles.includes(role)) throw new UserError('Your role in Room Finder does not allow this.', 403);
    return { role, campId: campFor(ctx, app).campId };
  };
  const EDIT = ['operator', 'admin'], ADMIN = ['admin'];

  /** The picture, kept by the browser for a long time: its address changes with every new picture (?v=). */
  async function sendMap(ctx, campId) {
    const file = await rooms.mapFile(campId);
    if (!file) throw new UserError('No layout picture has been put yet.', 404);
    const versioned = String(ctx.url.searchParams.get('v') || '') === String(file.ver);
    ctx.send(200, file.content, file.type, { 'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache' });
  }
  async function sendPart(ctx, campId, name) {
    const file = await rooms.partFile(campId, String(name || ''));
    if (!file) throw new UserError('There is no such part of the picture.', 404);
    const versioned = String(ctx.url.searchParams.get('v') || '') === String(file.ver);
    ctx.send(200, file.content, file.type, { 'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache' });
  }

  router.get('/api/rooms/view', async ctx => { ctx.json(200, rooms.view(access(ctx).campId)); });
  router.get('/api/rooms/rooms', async ctx => { ctx.json(200, { rooms: rooms.campRooms(access(ctx).campId) }); });
  router.get('/api/rooms/map', async ctx => sendMap(ctx, access(ctx).campId));
  router.put('/api/rooms/map', async ctx => {
    const { campId } = access(ctx, ADMIN);
    const content = await ctx.buffer(Rooms.MAX_MAP_BYTES);
    const fileName = String(ctx.url.searchParams.get('fileName') || '');
    ctx.json(200, await rooms.setMap(ctx.user, campId, content, fileName, ctx.ip));
  });
  router.get('/api/rooms/part', async ctx => sendPart(ctx, access(ctx).campId, ctx.url.searchParams.get('name')));
  router.put('/api/rooms/part', async ctx => {
    const { campId } = access(ctx, ADMIN);
    const content = await ctx.buffer(Rooms.MAX_PART_BYTES);
    const q = ctx.url.searchParams;
    ctx.json(200, await rooms.putPart(ctx.user, campId, q.get('v'), String(q.get('name') || ''), content));
  });

  const step = (name, roles, run) => router.post(`/api/rooms/${name}`, async ctx => {
    const { campId } = access(ctx, roles), body = await ctx.body(SMALL);
    ctx.json(200, await run(ctx.user, campId, body && typeof body === 'object' ? body : {}, ctx.ip));
  });
  step('place', EDIT, (u, c, b, ip) => rooms.placeRoom(u, c, b, ip));
  step('unplace', EDIT, (u, c, b, ip) => rooms.removePlace(u, c, b, ip));
  step('mark', EDIT, (u, c, b, ip) => rooms.saveMark(u, c, b, ip));
  step('unmark', EDIT, (u, c, b, ip) => rooms.removeMark(u, c, b, ip));
  step('path', EDIT, (u, c, b, ip) => rooms.savePath(u, c, b, ip));
  step('unpath', EDIT, (u, c, b, ip) => rooms.removePath(u, c, b, ip));
  step('scale', ADMIN, (u, c, b, ip) => rooms.setScale(u, c, b, ip));
  step('open', ADMIN, (u, c, b, ip) => rooms.setOpen(u, c, b, ip));
  step('home', ADMIN, (u, c, b, ip) => rooms.setHome(u, c, b, ip));
  step('parts', ADMIN, (u, c, b, ip) => rooms.finishParts(u, c, b, ip));
  step('geo', ADMIN, (u, c, b, ip) => rooms.setGeo(u, c, b, ip));

  // ------------------------------------------------------------------ without signing in
  const publicCamp = ctx => {
    const id = String(ctx.params.camp || '');
    if (!CAMP_ID.test(id)) throw new UserError('There is no such camp.', 404);
    return id;
  };
  const findDir = path.join(config.publicDir, 'find');
  const page = (ctx, file) => {
    if (!staticFiles.serve(ctx.req, ctx.res, path.join(findDir, file), 'no-cache')) ctx.send(404, 'Not found');
    else ctx.handled();
  };
  router.get('/find', { auth: 'none' }, async ctx => ctx.send(404, 'Open the address of your camp, for example /find/gv/'));
  router.get('/find/:camp', { auth: 'none' }, async ctx => ctx.redirect(`/find/${encodeURIComponent(publicCamp(ctx))}/`));
  router.get('/find/:camp/', { auth: 'none' }, async ctx => { rooms.openView(publicCamp(ctx)); page(ctx, 'index.html'); });
  // the map and search files, used by /find/<camp>/ and by the Room Finder app
  router.get('/find-files/:file', { auth: 'none' }, async ctx => {
    const file = String(ctx.params.file || '');
    // files kept elsewhere in the project: the rules, and the QR code maker and the company logo of Assets (for the posters)
    const elsewhere = {
      'rooms-core.js': ['src', 'domain', 'rooms.js'],
      'qrcode.js': ['public', 'apps', 'assets', 'vendor', 'qrcode.js'],
      'logo.png': ['public', 'apps', 'assets', 'logo.png'],
    }[file];
    if (elsewhere) {
      if (!staticFiles.serve(ctx.req, ctx.res, path.join(config.root, ...elsewhere), 'no-cache')) ctx.send(404, 'Not found'); else ctx.handled();
      return;
    }
    if (!/^(find|map-view|room-search)\.(js|css)$/.test(file)) return ctx.send(404, 'Not found');
    page(ctx, file);
  });
  router.get('/api/find/:camp', { auth: 'none' }, async ctx => {
    const v = rooms.openView(publicCamp(ctx));
    ctx.json(200, { camp: { id: v.camp.id, name: v.camp.name }, map: v.map, places: v.places, marks: v.marks, paths: v.paths, mPerWidth: v.mPerWidth, home: v.home, geo: v.geo });
  });
  router.get('/api/find/:camp/map', { auth: 'none' }, async ctx => {
    const campId = publicCamp(ctx);
    rooms.openView(campId);
    await sendMap(ctx, campId);
  });
  router.get('/api/find/:camp/part/:name', { auth: 'none' }, async ctx => {
    const campId = publicCamp(ctx);
    rooms.openView(campId);
    await sendPart(ctx, campId, ctx.params.name);
  });
}

module.exports = { register };
