import type { models } from '../../../../wailsjs/go/models';
import {
    fileKey, fileToValue, keyProblem, nextEntryId, parseDockerConfig, textToBase64, type Entry, type KeyProblem,
} from '../../shared/dataEditor/dataEditorModel';

/**
 * The new-Secret form's model. Pure functions only, so what is sent and what
 * blocks the review are tested without a cluster.
 *
 * Every type keeps its own fields while the form is open, so switching type
 * and back loses nothing; only the selected type is sent. Opaque and the
 * custom type are the same key/value rows under a different type string.
 */

export type SecretTypeId = 'opaque' | 'tls' | 'docker' | 'basic' | 'ssh' | 'custom';

/** The types the form offers, in the order it shows them. `k8s` is '' for the custom type, which the user types. */
export const SECRET_TYPES: readonly { id: SecretTypeId; k8s: string }[] = [
    { id: 'opaque', k8s: 'Opaque' },
    { id: 'tls', k8s: 'kubernetes.io/tls' },
    { id: 'docker', k8s: 'kubernetes.io/dockerconfigjson' },
    { id: 'basic', k8s: 'kubernetes.io/basic-auth' },
    { id: 'ssh', k8s: 'kubernetes.io/ssh-auth' },
    { id: 'custom', k8s: '' },
];

/** The keys the typed forms fill, as the Kubernetes Secret types name them. */
export const KEY = {
    tlsCrt: 'tls.crt',
    tlsKey: 'tls.key',
    docker: '.dockerconfigjson',
    username: 'username',
    password: 'password',
    ssh: 'ssh-privatekey',
} as const;

/** The keys a typed form fills itself; an extra key may not reuse them. */
export const RESERVED_KEYS: Record<SecretTypeId, readonly string[]> = {
    opaque: [],
    custom: [],
    tls: [KEY.tlsCrt, KEY.tlsKey],
    docker: [KEY.docker],
    basic: [KEY.username, KEY.password],
    ssh: [KEY.ssh],
};

export interface MetaRow { id: number; key: string; value: string }

export interface SecretForm {
    type: SecretTypeId;
    name: string;
    namespace: string;
    customType: string;
    /** Opaque and custom-type keys. */
    rows: Entry[];
    tls: { cert: string; key: string; extra: Entry[] };
    /** `json` is what DockerConfigForm last reported; '' until its first edit. */
    docker: { json: string; extra: Entry[] };
    basic: { username: string; password: string; extra: Entry[] };
    ssh: { key: string; extra: Entry[] };
    labels: MetaRow[];
    annotations: MetaRow[];
}

export function initialForm(namespace: string): SecretForm {
    return {
        type: 'opaque',
        name: '',
        namespace,
        customType: '',
        rows: [],
        tls: { cert: '', key: '', extra: [] },
        docker: { json: '', extra: [] },
        basic: { username: '', password: '', extra: [] },
        ssh: { key: '', extra: [] },
        labels: [],
        annotations: [],
    };
}

export type NameProblem = 'empty' | 'invalid' | 'length';

const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;

/** Mirrors the API server's IsDNS1123Subdomain, so a bad name is marked while it is typed. */
export function nameProblem(name: string): NameProblem | null {
    if (name === '') return 'empty';
    if (name.length > 253) return 'length';
    return DNS_SUBDOMAIN.test(name) ? null : 'invalid';
}

/** keyProblem, plus a key the typed form already fills counting as a duplicate. */
export function rowProblem(row: Entry, rows: Entry[], reserved: readonly string[]): KeyProblem | null {
    if (reserved.includes(row.key)) return 'duplicate';
    return keyProblem(row.key, rows, row.id);
}

const blank = (s: string) => s.trim() === '';

/** The registries DockerConfigForm reported with a server; the others are not written to the JSON. */
const registryCount = (json: string) => (json ? (parseDockerConfig(json) ?? []).filter((r) => r.server).length : 0);

/** The key/value rows the selected type sends alongside its fixed fields. */
export function activeRows(f: SecretForm): Entry[] {
    switch (f.type) {
        case 'opaque': case 'custom': return f.rows;
        case 'tls': return f.tls.extra;
        case 'docker': return f.docker.extra;
        case 'basic': return f.basic.extra;
        case 'ssh': return f.ssh.extra;
    }
}

const toEntry = (e: Entry): models.DataEntry => ({ key: e.key, value: e.binary ? e.value : textToBase64(e.value), binary: e.binary });
const textEntry = (key: string, value: string): models.DataEntry => ({ key, value: textToBase64(value), binary: false });

/** The selected type's fixed fields that are filled in; an empty one is left out rather than sent empty. */
function fixedEntries(f: SecretForm): models.DataEntry[] {
    const out: models.DataEntry[] = [];
    const add = (key: string, value: string) => { if (!blank(value)) out.push(textEntry(key, value)); };
    switch (f.type) {
        case 'tls': add(KEY.tlsCrt, f.tls.cert); add(KEY.tlsKey, f.tls.key); break;
        case 'docker': if (registryCount(f.docker.json) > 0) add(KEY.docker, f.docker.json); break;
        case 'basic': add(KEY.username, f.basic.username); add(KEY.password, f.basic.password); break;
        case 'ssh': add(KEY.ssh, f.ssh.key); break;
        default: break;
    }
    return out;
}

export function k8sType(f: SecretForm): string {
    return f.type === 'custom' ? f.customType.trim() : SECRET_TYPES.find((t) => t.id === f.type)!.k8s;
}

const metaMap = (rows: MetaRow[]) =>
    Object.fromEntries(rows.filter((r) => r.key !== '' || r.value !== '').map((r) => [r.key, r.value]));

/** What CreateSecret takes. */
export function draftFor(f: SecretForm): models.SecretDraft {
    return {
        namespace: f.namespace,
        name: f.name,
        type: k8sType(f),
        entries: [...fixedEntries(f), ...activeRows(f).map(toEntry)],
        labels: metaMap(f.labels),
        annotations: metaMap(f.annotations),
    } as models.SecretDraft;
}

/** What keeps the review closed, by field: the name says how it is wrong, a missing field is 'required', a bad row 'invalid'. */
export interface FormProblems {
    name?: NameProblem;
    namespace?: 'required';
    customType?: 'required';
    cert?: 'required';
    key?: 'required';
    registry?: 'required';
    credentials?: 'required';
    sshKey?: 'required';
    keys?: 'invalid';
    labels?: 'invalid';
    annotations?: 'invalid';
}

function metaInvalid(rows: MetaRow[]): boolean {
    const used = rows.filter((r) => r.key !== '' || r.value !== '');
    return used.some((r) => r.key === '') || new Set(used.map((r) => r.key)).size !== used.length;
}

/**
 * What keeps the review closed, by field. The API server checks only that a
 * kubernetes.io/tls or basic-auth key exists, not that it holds anything, so
 * an empty required field is caught here.
 */
export function formProblems(f: SecretForm): FormProblems {
    const p: FormProblems = {};
    const name = nameProblem(f.name);
    if (name) p.name = name;
    if (f.namespace === '') p.namespace = 'required';
    switch (f.type) {
        case 'custom': if (blank(f.customType)) p.customType = 'required'; break;
        case 'tls':
            if (blank(f.tls.cert)) p.cert = 'required';
            if (blank(f.tls.key)) p.key = 'required';
            break;
        case 'docker': if (registryCount(f.docker.json) === 0) p.registry = 'required'; break;
        case 'basic': if (blank(f.basic.username) && blank(f.basic.password)) p.credentials = 'required'; break;
        case 'ssh': if (blank(f.ssh.key)) p.sshKey = 'required'; break;
        default: break;
    }
    const rows = activeRows(f);
    if (rows.some((r) => rowProblem(r, rows, RESERVED_KEYS[f.type]) !== null)) p.keys = 'invalid';
    if (metaInvalid(f.labels)) p.labels = 'invalid';
    if (metaInvalid(f.annotations)) p.annotations = 'invalid';
    return p;
}

export const hasProblems = (p: FormProblems) => Object.keys(p).length > 0;

/** Anything typed in any type, so closing the tab asks first. The type and namespace alone are not. */
export function isDirty(f: SecretForm): boolean {
    const metaUsed = (rows: MetaRow[]) => rows.some((r) => r.key !== '' || r.value !== '');
    return f.name !== '' || f.customType !== '' || f.rows.length > 0
        || f.tls.cert !== '' || f.tls.key !== '' || f.tls.extra.length > 0
        || registryCount(f.docker.json) > 0 || f.docker.extra.length > 0
        || f.basic.username !== '' || f.basic.password !== '' || f.basic.extra.length > 0
        || f.ssh.key !== '' || f.ssh.extra.length > 0
        || metaUsed(f.labels) || metaUsed(f.annotations);
}

export interface RowValue { key: string; value: string; binary: boolean }

/** Adds the items as rows; an item whose key is already there replaces that row's value. */
export function upsertRows(rows: Entry[], items: RowValue[]): { rows: Entry[]; added: number; replaced: number } {
    const out = [...rows];
    let added = 0;
    let replaced = 0;
    for (const it of items) {
        const i = out.findIndex((r) => r.key === it.key);
        if (i >= 0) {
            out[i] = { ...out[i], value: it.value, binary: it.binary };
            replaced++;
        } else {
            out.push({ id: nextEntryId(), ...it });
            added++;
        }
    }
    return { rows: out, added, replaced };
}

/** Undoes the escapes a double-quoted .env value may carry. */
const unescape = (s: string) => s.replace(/\\([nrt"\\])/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' }[c] ?? c));

/**
 * KEY=VALUE lines as a .env file writes them: blank lines and # comments are
 * skipped, an `export ` prefix is dropped, a quoted value is taken whole and
 * an unquoted one loses a trailing ` # comment`. Lines that are not a pair are
 * reported by number (1-based) rather than guessed at.
 */
export function parseDotEnv(text: string): { entries: { key: string; value: string }[]; badLines: number[] } {
    const entries: { key: string; value: string }[] = [];
    const badLines: number[] = [];
    text.split(/\r?\n/).forEach((raw, i) => {
        const line = raw.trim();
        if (line === '' || line.startsWith('#')) return;
        const body = line.startsWith('export ') ? line.slice(7) : line;
        const eq = body.indexOf('=');
        const key = eq > 0 ? body.slice(0, eq).trim() : '';
        if (key === '') {
            badLines.push(i + 1);
            return;
        }
        let value = body.slice(eq + 1).trim();
        const q = value[0];
        if ((q === '"' || q === "'") && value.length >= 2 && value.endsWith(q)) {
            value = q === '"' ? unescape(value.slice(1, -1)) : value.slice(1, -1);
        } else {
            value = value.replace(/\s+#.*$/, '');
        }
        entries.push({ key, value });
    });
    return { entries, badLines };
}

const PEM_CERT = /-----BEGIN CERTIFICATE-----/;
const PEM_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** Whether a PEM file is the certificate or the key; null for neither, or both in one file. */
export function classifyPem(text: string): 'cert' | 'key' | null {
    const cert = PEM_CERT.test(text);
    const key = PEM_KEY.test(text);
    if (cert === key) return null;
    return cert ? 'cert' : 'key';
}

/** The key/value rows of the selected type, replaced. */
export function withActiveRows(f: SecretForm, rows: Entry[]): SecretForm {
    switch (f.type) {
        case 'opaque': case 'custom': return { ...f, rows };
        case 'tls': return { ...f, tls: { ...f.tls, extra: rows } };
        case 'docker': return { ...f, docker: { ...f.docker, extra: rows } };
        case 'basic': return { ...f, basic: { ...f.basic, extra: rows } };
        case 'ssh': return { ...f, ssh: { ...f.ssh, extra: rows } };
    }
}

/**
 * Files dropped on or picked for the form. A TLS certificate and key, and an
 * ssh private key, go to their fields by what the file holds rather than by
 * its name; every other file becomes a key named after it (an existing key of
 * that name gets the new value).
 */
export function placeFiles(f: SecretForm, files: { name: string; bytes: Uint8Array }[]): { form: SecretForm; added: number; replaced: number } {
    let next = f;
    const rest: RowValue[] = [];
    for (const file of files) {
        const v = fileToValue(file.bytes);
        const pem = v.binary ? null : classifyPem(v.value);
        if (next.type === 'tls' && pem) {
            next = { ...next, tls: { ...next.tls, [pem]: v.value } };
        } else if (next.type === 'ssh' && pem === 'key') {
            next = { ...next, ssh: { ...next.ssh, key: v.value } };
        } else {
            rest.push({ key: fileKey(file.name), ...v });
        }
    }
    const r = upsertRows(activeRows(next), rest);
    return { form: withActiveRows(next, r.rows), added: r.added, replaced: r.replaced };
}
