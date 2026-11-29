import { describe, expect, it } from 'vitest';
import { base64ToBytes, buildDockerConfig, nextEntryId, textToBase64, type Entry } from '../../shared/dataEditor/dataEditorModel';
import {
    classifyPem, draftFor, formProblems, hasProblems, initialForm, isDirty, nameProblem, parseDotEnv,
    placeFiles, rowProblem, upsertRows, type SecretForm,
} from './secretCreateModel';

const row = (key: string, value = 'v', binary = false): Entry => ({ id: nextEntryId(), key, value, binary });
const form = (patch: Partial<SecretForm>): SecretForm => ({ ...initialForm('default'), name: 'app', ...patch });
const decoded = (f: SecretForm) =>
    Object.fromEntries(draftFor(f).entries.map((e) => [e.key, e.binary ? e.value : new TextDecoder().decode(base64ToBytes(e.value))]));

describe('nameProblem', () => {
    it('accepts a DNS-1123 subdomain', () => {
        expect(nameProblem('web-tls.v2')).toBeNull();
    });
    it('names what is wrong', () => {
        expect(nameProblem('')).toBe('empty');
        expect(nameProblem('Web')).toBe('invalid');
        expect(nameProblem('-web')).toBe('invalid');
        expect(nameProblem('a b')).toBe('invalid');
        expect(nameProblem('a'.repeat(254))).toBe('length');
    });
});

describe('draftFor', () => {
    it('sends only the selected type, with its k8s type string', () => {
        const f = form({ type: 'tls', rows: [row('ignored')], tls: { cert: 'CERT', key: 'KEY', extra: [row('ca.crt', 'CA')] } });
        const d = draftFor(f);
        expect(d).toMatchObject({ namespace: 'default', name: 'app', type: 'kubernetes.io/tls' });
        expect(decoded(f)).toEqual({ 'tls.crt': 'CERT', 'tls.key': 'KEY', 'ca.crt': 'CA' });
    });

    it('leaves out an empty optional field instead of sending an empty value', () => {
        const f = form({ type: 'basic', basic: { username: '', password: 's3cret', extra: [] } });
        expect(decoded(f)).toEqual({ password: 's3cret' });
    });

    it('keeps a binary row as base64 and encodes text', () => {
        const raw = btoa(String.fromCharCode(0xff, 0x00, 0xfe));
        const f = form({ rows: [row('keystore.p12', raw, true), row('user', 'héllo')] });
        const entries = draftFor(f).entries;
        expect(entries).toContainEqual({ key: 'keystore.p12', value: raw, binary: true });
        expect(entries).toContainEqual({ key: 'user', value: textToBase64('héllo'), binary: false });
    });

    it('uses the typed type for a custom secret and shares the Opaque rows', () => {
        const f = form({ type: 'custom', customType: ' example.com/thing ', rows: [row('a', '1')] });
        expect(draftFor(f).type).toBe('example.com/thing');
        expect(decoded(f)).toEqual({ a: '1' });
    });

    it('sends the registry JSON and the metadata rows that have a key', () => {
        const json = buildDockerConfig([{ id: 1, server: 'ghcr.io', username: 'me', password: 'pw', email: '' }]);
        const f = form({
            type: 'docker',
            docker: { json, extra: [] },
            labels: [{ id: 1, key: 'app', value: 'web' }, { id: 2, key: '', value: '' }],
            annotations: [{ id: 3, key: 'owner', value: 'team' }],
        });
        const d = draftFor(f);
        expect(d.type).toBe('kubernetes.io/dockerconfigjson');
        expect(decoded(f)['.dockerconfigjson']).toBe(json);
        expect(d.labels).toEqual({ app: 'web' });
        expect(d.annotations).toEqual({ owner: 'team' });
    });
});

describe('formProblems', () => {
    it('is empty for a complete form', () => {
        expect(hasProblems(formProblems(form({ rows: [row('a')] })))).toBe(false);
    });

    it('requires the fields each type cannot do without', () => {
        expect(formProblems(form({ type: 'tls', tls: { cert: 'C', key: '  ', extra: [] } }))).toMatchObject({ key: 'required' });
        expect(formProblems(form({ type: 'tls', tls: { cert: '', key: 'K', extra: [] } }))).toMatchObject({ cert: 'required' });
        expect(formProblems(form({ type: 'basic' }))).toMatchObject({ credentials: 'required' });
        expect(formProblems(form({ type: 'ssh' }))).toMatchObject({ sshKey: 'required' });
        expect(formProblems(form({ type: 'custom', customType: ' ' }))).toMatchObject({ customType: 'required' });
        expect(formProblems(form({ type: 'docker' }))).toMatchObject({ registry: 'required' });
        const noServer = buildDockerConfig([{ id: 1, server: '', username: 'me', password: '', email: '' }]);
        expect(formProblems(form({ type: 'docker', docker: { json: noServer, extra: [] } }))).toMatchObject({ registry: 'required' });
    });

    it('flags the name, the namespace and bad keys', () => {
        expect(formProblems(form({ name: 'Bad' }))).toMatchObject({ name: 'invalid' });
        expect(formProblems(form({ namespace: '' }))).toMatchObject({ namespace: 'required' });
        expect(formProblems(form({ rows: [row('a'), row('a')] }))).toMatchObject({ keys: 'invalid' });
        expect(formProblems(form({ type: 'tls', tls: { cert: 'C', key: 'K', extra: [row('tls.key')] } }))).toMatchObject({ keys: 'invalid' });
        expect(formProblems(form({ labels: [{ id: 1, key: '', value: 'x' }] }))).toMatchObject({ labels: 'invalid' });
        expect(formProblems(form({ annotations: [{ id: 1, key: 'a', value: '1' }, { id: 2, key: 'a', value: '2' }] }))).toMatchObject({ annotations: 'invalid' });
    });

    it('ignores the inactive types', () => {
        expect(hasProblems(formProblems(form({ type: 'opaque', tls: { cert: '', key: '', extra: [row('bad key')] } })))).toBe(false);
    });
});

describe('rowProblem', () => {
    it('treats a reserved key as a duplicate', () => {
        const extra = [row('tls.crt')];
        expect(rowProblem(extra[0], extra, ['tls.crt', 'tls.key'])).toBe('duplicate');
        expect(rowProblem(row('ok'), extra, ['tls.crt'])).toBeNull();
    });
});

describe('isDirty', () => {
    it('is clean with only the defaults', () => {
        expect(isDirty(initialForm('default'))).toBe(false);
        expect(isDirty({ ...initialForm('default'), type: 'tls', namespace: 'other' })).toBe(false);
    });
    it('is dirty once anything is entered, in any type', () => {
        expect(isDirty({ ...initialForm('default'), name: 'x' })).toBe(true);
        expect(isDirty({ ...initialForm('default'), ssh: { key: 'K', extra: [] } })).toBe(true);
        expect(isDirty({ ...initialForm('default'), labels: [{ id: 1, key: 'a', value: '' }] })).toBe(true);
    });
});

describe('parseDotEnv', () => {
    it('reads KEY=VALUE lines, skipping blanks and comments', () => {
        const r = parseDotEnv('# db\nDB_HOST=localhost\n\nexport DB_PORT = 5432\nAPI_KEY="a b#c"\nQUOTED=\'x $y\'\nTRAIL=val # note\nEMPTY=\n');
        expect(r.entries).toEqual([
            { key: 'DB_HOST', value: 'localhost' },
            { key: 'DB_PORT', value: '5432' },
            { key: 'API_KEY', value: 'a b#c' },
            { key: 'QUOTED', value: 'x $y' },
            { key: 'TRAIL', value: 'val' },
            { key: 'EMPTY', value: '' },
        ]);
        expect(r.badLines).toEqual([]);
    });
    it('unescapes double-quoted values and reports lines it cannot read', () => {
        const r = parseDotEnv('A="line1\\nline2"\r\nnot a pair\n=nokey\nB=1');
        expect(r.entries).toEqual([{ key: 'A', value: 'line1\nline2' }, { key: 'B', value: '1' }]);
        expect(r.badLines).toEqual([2, 3]);
    });
});

describe('upsertRows', () => {
    it('adds new keys and replaces the value of existing ones', () => {
        const rows = [row('a', 'old'), row('b', 'keep')];
        const r = upsertRows(rows, [{ key: 'a', value: 'new', binary: false }, { key: 'c', value: 'Zm9v', binary: true }]);
        expect(r.added).toBe(1);
        expect(r.replaced).toBe(1);
        expect(r.rows.map((x) => [x.key, x.value, x.binary])).toEqual([['a', 'new', false], ['b', 'keep', false], ['c', 'Zm9v', true]]);
        expect(r.rows[0].id).toBe(rows[0].id);
    });
});

describe('classifyPem', () => {
    it('tells a certificate from a key', () => {
        expect(classifyPem('-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----')).toBe('cert');
        expect(classifyPem('-----BEGIN PRIVATE KEY-----\nMII')).toBe('key');
        expect(classifyPem('-----BEGIN RSA PRIVATE KEY-----\nMII')).toBe('key');
        expect(classifyPem('-----BEGIN EC PRIVATE KEY-----\nMII')).toBe('key');
    });
    it('leaves anything else, or both in one file, unclassified', () => {
        expect(classifyPem('hello')).toBeNull();
        expect(classifyPem('-----BEGIN CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----')).toBeNull();
    });
});

describe('placeFiles', () => {
    const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
    const CERT = '-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----\n';
    const KEY = '-----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----\n';

    it('puts Opaque files in as keys named after the file', () => {
        const r = placeFiles(form({ rows: [row('app.properties', 'old')] }), [file('app.properties', 'new'), file('my key.txt', 'x')]);
        expect(r.form.rows.map((x) => [x.key, x.value])).toEqual([['app.properties', 'new'], ['my_key.txt', 'x']]);
        expect([r.added, r.replaced]).toEqual([1, 1]);
    });

    it('sorts TLS files by what they hold, whatever they are called', () => {
        const r = placeFiles(form({ type: 'tls' }), [file('a.pem', KEY), file('b.pem', CERT), file('ca.crt', 'CA')]);
        expect(r.form.tls.cert).toBe(CERT);
        expect(r.form.tls.key).toBe(KEY);
        expect(r.form.tls.extra.map((x) => x.key)).toEqual(['ca.crt']);
    });

    it('takes a private key file as the ssh key and anything else as an extra key', () => {
        const ssh = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n-----END OPENSSH PRIVATE KEY-----\n';
        const r = placeFiles(form({ type: 'ssh' }), [file('known_hosts', 'host ssh-ed25519 AAAA'), file('id_ed25519', ssh)]);
        expect(r.form.ssh.key).toBe(ssh);
        expect(r.form.ssh.extra.map((x) => x.key)).toEqual(['known_hosts']);
    });

    it('keeps a binary file as base64', () => {
        const r = placeFiles(form({}), [{ name: 'k.p12', bytes: new Uint8Array([0xff, 0x00]) }]);
        expect(r.form.rows[0]).toMatchObject({ key: 'k.p12', binary: true, value: btoa(String.fromCharCode(0xff, 0x00)) });
    });
});
