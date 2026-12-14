-- One device per account: the first browser a person signs in from becomes theirs.
-- any_device: true / false = chosen by an admin; NULL = automatic (portal admins and accounts that are only
-- a gate guard may use any device, everyone else one; see src/domain/devices.js).
-- Only a SHA-256 of the device key is stored. Browsers signed in now stay signed in; their device is linked
-- the next time they sign in.
ALTER TABLE users
  ADD COLUMN any_device        boolean,
  ADD COLUMN device_hash       text,
  ADD COLUMN device_name       text,
  ADD COLUMN device_linked_at  timestamptz,
  ADD COLUMN device_refused_at timestamptz, -- the last time someone with the right password was refused
  ADD COLUMN device_refused    text;        -- and from what: 'Chrome on Windows'
ALTER TABLE sessions ADD COLUMN device_hash text;
