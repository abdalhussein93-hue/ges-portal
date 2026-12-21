'use strict';
/** Creates all repositories and services for one database. */
const { Database } = require('./db/database');
const { migrate } = require('./db/migrate');
const apps = require('./domain/apps');
const { UsersRepository } = require('./repositories/users');
const { SessionsRepository } = require('./repositories/sessions');
const { AuditRepository } = require('./repositories/audit');
const { DocumentsRepository } = require('./repositories/documents');
const { FilesRepository } = require('./repositories/files');
const { AuthService } = require('./services/auth');
const { UserAdminService } = require('./services/user-admin');
const { DocumentService } = require('./services/documents');
const { LiveHub } = require('./services/live');
const { DiningScansRepository } = require('./repositories/dining-scans');
const { DiningService } = require('./services/dining');
const { CampsService } = require('./services/camps');
const { MenuService } = require('./services/menu');
const { MenuCostService } = require('./services/menu-cost');
const { ParcelService } = require('./services/parcel');
const { AssetsService } = require('./services/assets');
const { RoomsService } = require('./services/rooms');
const { SummaryService } = require('./services/summary');

/**
 * @param {{log?: Function, migrate?: boolean}} options  migrate=false: the caller migrates later
 *   (the server does it only after it holds the single-writer lock)
 */
async function createContainer(config, { log = console.log, migrate: runMigrations = true } = {}) {
  const db = new Database(config.databaseUrl, { max: config.databasePoolSize });
  if (runMigrations) await migrate(db, log);
  const users = new UsersRepository(db);
  const sessions = new SessionsRepository(db);
  const audit = new AuditRepository(db);
  const files = new FilesRepository(db);
  const documentsRepo = new DocumentsRepository(db);
  const auth = new AuthService({ users, sessions, audit, config });
  const userAdmin = new UserAdminService({ users, sessions, audit, appRoles: Object.fromEntries(apps.list().map(a => [a.id, Object.keys(a.roles)])), scopedAppIds: apps.list().filter(a => a.scoped).map(a => a.id) });
  const documents = new DocumentService({ db, documents: documentsRepo, apps, config, log });
  const live = new LiveHub();
  const dining = new DiningService({ scans: new DiningScansRepository(db), documents, live, audit });
  const menu = new MenuService({ documents, live, audit });
  const menuCost = new MenuCostService({ documents, live, audit });
  const camps = new CampsService({ db, documents, apps, live, audit, log });
  const parcel = new ParcelService({ documents, camps, scans: dining.scans, live, audit });
  const assets = new AssetsService({ documents, live, audit });
  const rooms = new RoomsService({ documents, files, camps, live, audit });
  const summary = new SummaryService({ documents, camps, scans: dining.scans, parcel, users, audit, live });
  return { config, db, apps, users, sessions, audit, files, auth, userAdmin, documents, live, dining, menu, menuCost, parcel, assets, rooms, camps, summary };
}

module.exports = { createContainer };
