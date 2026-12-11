import fs from 'fs';
import path from 'path';
import { load as parseYaml } from 'js-yaml';
import type { AuditRule, RequiredFieldSpec, VocabConfig } from './types';

/**
 * Loads YAML configuration files from /config as structured data.
 * Rules and required fields live outside application code and are materialized as graph nodes.
 */
export function loadVocabConfig(rootDir = process.cwd()): VocabConfig {
  const filePath = path.join(rootDir, 'config', 'vocab.yaml');
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseYaml(raw) as VocabConfig;
}

export function loadRulesConfig(rootDir = process.cwd()): AuditRule[] {
  const filePath = path.join(rootDir, 'config', 'rules.yaml');
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = parseYaml(raw) as { rules?: AuditRule[] };
  return parsed?.rules ?? [];
}

export function loadRequiredFieldsConfig(rootDir = process.cwd()): RequiredFieldSpec[] {
  const filePath = path.join(rootDir, 'config', 'required_fields.yaml');
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = parseYaml(raw) as { required_fields?: RequiredFieldSpec[] };
  return parsed?.required_fields ?? [];
}
