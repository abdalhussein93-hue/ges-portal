'use strict';
/**
 * Building blocks shared by the app definitions.
 *
 * An app definition has:
 *   id, name, description, icon, color      shown on the portal home page
 *   path                                    URL of the app, e.g. "/camp/"
 *   roles                                   {role: name shown}, the roles people can have in this app
 *   textMode                                'strict' | 'markup' (see text.js)
 *   seedFile                                optional starting data file name in seed/
 *   files                                   files the app may store: {name: {maxBytes, writeRole, readRole?}}
 *   isRootKey(key)                          is this a valid top-level section of the document?
 *   checkPermission(role, op, {doc, user})  null if allowed, else a message for the user
 *   prepareOps(role, user, ops, doc)        optional: adjust ops before saving -> {ops, changed, added}
 *                                           added: ops (already in `ops`) the browser did not send; it
 *                                           applies them without reloading
 *   filterDoc(doc, role, user) / filterOps(ops, role, user)   remove what this user may not see
 *   scoped                                  true if access can be limited per department (user.scopes[id])
 *   perCamp                                 true if each camp has its own set of data (see domain/camps.js)
 *   onlyCamp                                optional camp id: one set of data, used by this camp's people only
 *   checkPermission ctx also has `ops` (every op of the save) and user.campAccess (the person's camps)
 *   scopeLabel(doc, role, user)             optional: what this user can open, for the home page
 *   normalise(doc)                          fix data in place after a change; returns the top-level
 *                                           sections it changed (empty array = nothing)
 *   importDocument(fileContent)             turn an uploaded desktop data file into a document
 */

const { LABELS } = require('../roles');

/** Viewers read only; operators and admins may change everything inside the app. */
function editorsMayChangeAll(role) {
  if (role === 'admin' || role === 'operator') return null;
  return 'Your account can only view this app.';
}

const identity = x => x;
const noNormalise = () => [];

function defineApp(def) {
  const app = Object.assign({
    roles: LABELS,
    textMode: 'markup',
    seedFile: null,
    files: {},
    filterDoc: identity,
    filterOps: identity,
    normalise: noNormalise,
    checkPermission: editorsMayChangeAll,
  }, def);
  for (const k of ['id', 'name', 'path', 'isRootKey', 'importDocument']) {
    if (!app[k]) throw new Error(`App definition is missing "${k}"`);
  }
  return Object.freeze(app);
}

/** Error whose message can be shown to the user as is. */
class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.expose = true; }
}

module.exports = { defineApp, editorsMayChangeAll, UserError };
