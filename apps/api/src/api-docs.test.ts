import fs from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { openApiSpec } from './lib/openapi.js';

const app = createApp();

describe('public API documentation', () => {
  it('describes every public route with the permission it really needs, and no others', () => {
    const source = fs.readFileSync(new URL('./modules/external/external.routes.ts', import.meta.url), 'utf8');
    const inCode = [
      ...source.matchAll(/externalRouter\.(get|post|put|patch|delete)\(\s*'([^']+)',\s*(?:requireApiKeyScope\('([^']+)'\))?/g),
    ].flatMap(([, method, path, scope]) => {
      const actions = /:action\(([^)]+)\)/.exec(path);
      return (actions ? actions[1].split('|') : ['']).map(
        (action) =>
          `${method} ${path.replace(/:action\([^)]+\)/, action).replace(/:(\w+)/g, '{$1}')} ${scope ?? 'any key'}`
      );
    });
    const inDocs = Object.entries(openApiSpec.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]) => `${method} ${path} ${op['x-scope'] ?? 'any key'}`)
    );
    expect(inCode.length).toBe(source.match(/externalRouter\.(get|post|put|patch|delete)\(/g)!.length + 1);
    expect(inDocs.sort()).toEqual(inCode.sort());
  });

  it('only refers to objects that are described', () => {
    const names = [...JSON.stringify(openApiSpec).matchAll(/#\/components\/schemas\/(\w+)/g)].map((m) => m[1]);
    expect(names.filter((name) => !(name in openApiSpec.components.schemas))).toEqual([]);
  });

  it('is open to everyone as JSON and as text for AI assistants', async () => {
    const spec = await request(app).get('/api/docs.json').expect(200);
    expect(spec.body.info.title).toBe('Neqtra API');
    const llms = await request(app).get('/api/docs/llms.txt').expect(200).expect('Content-Type', /text\/plain/);
    expect(llms.text).toContain('## POST /leads');
    await request(app).get('/api/docs').expect(302).expect('Location', /\/docs\.html$/);
  });
});
