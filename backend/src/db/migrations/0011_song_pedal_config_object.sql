-- 0011_song_pedal_config_object.sql — song_pedal_configs.config holds a jsonb object, not the JSON
-- text wrapped in a jsonb string. Rows written before this file are unwrapped; updated_at is left
-- alone because this is a normalisation, not a user edit. Re-runnable.
UPDATE song_pedal_configs
SET config = (config #>> '{}')::jsonb
WHERE jsonb_typeof(config) = 'string';

ALTER TABLE song_pedal_configs DROP CONSTRAINT IF EXISTS song_pedal_configs_config_is_object;
ALTER TABLE song_pedal_configs ADD CONSTRAINT song_pedal_configs_config_is_object
  CHECK (jsonb_typeof(config) = 'object');
