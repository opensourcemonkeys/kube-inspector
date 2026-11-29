import { useState } from 'react';
import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { VscCloudUpload } from 'react-icons/vsc';
import { useT } from '../../../i18n/useT';
import { SecretInput } from '../../shared/dataEditor/DockerConfigForm';
import { bytesToText } from '../../shared/dataEditor/dataEditorModel';
import TlsSummary from '../../shared/dataEditor/TlsSummary';
import { pickFile } from '../../shared/dataEditor/ValuePane';
import MaskedTextarea from './MaskedTextarea';
import { KEY, type FormProblems, type SecretForm } from './secretCreateModel';

// Examples and browser hints, not UI text.
const NO_AUTOFILL = 'off';
const PEM_KEY_EXAMPLE = '-----BEGIN PRIVATE KEY-----';
const PEM_CERT_EXAMPLE = '-----BEGIN CERTIFICATE-----';

/** A PEM or key field: pasted, or read from a file that has to be text. */
function PemField({ id, label, hint, value, onChange, masked, invalid }: {
    id: string;
    label: string;
    hint: string;
    value: string;
    onChange: (v: string) => void;
    masked: boolean;
    invalid: boolean;
}) {
    const t = useT();
    const [notText, setNotText] = useState(false);
    const load = async () => {
        const file = await pickFile();
        if (!file) return;
        const text = bytesToText(file.bytes);
        setNotText(text === null);
        if (text !== null) onChange(text);
    };
    return (
        <div className="dlg-field">
            <div className="sc-field-head">
                <label htmlFor={id} className="dlg-label">{label} <span className="dlg-label__hint">{hint}</span></label>
                <Button label={t('panels:secretCreate.fromFile')} icon={<VscCloudUpload size={14} />} text size="small" onClick={() => void load()} />
            </div>
            <MaskedTextarea id={id} value={value} onChange={(v) => { setNotText(false); onChange(v); }} rows={4} masked={masked} invalid={invalid}
                placeholder={masked ? PEM_KEY_EXAMPLE : PEM_CERT_EXAMPLE} />
            {invalid && <p className="dlg-error">{t('panels:secretCreate.required')}</p>}
            {notText && <p className="dlg-error">{t('panels:secretCreate.notPem')}</p>}
        </div>
    );
}

export function TlsFields({ form, problems, onChange }: { form: SecretForm; problems: FormProblems; onChange: (tls: SecretForm['tls']) => void }) {
    const t = useT();
    const { tls } = form;
    return (
        <div className="dlg-form">
            <PemField id="sc-tls-crt" label={t('panels:secretCreate.tls.cert')} hint={KEY.tlsCrt} value={tls.cert} masked={false}
                invalid={problems.cert !== undefined} onChange={(cert) => onChange({ ...tls, cert })} />
            <PemField id="sc-tls-key" label={t('panels:secretCreate.tls.key')} hint={KEY.tlsKey} value={tls.key} masked
                invalid={problems.key !== undefined} onChange={(key) => onChange({ ...tls, key })} />
            {tls.cert.trim() !== '' && <TlsSummary cert={tls.cert} keyPem={tls.key} />}
        </div>
    );
}

export function BasicAuthFields({ form, problems, onChange }: { form: SecretForm; problems: FormProblems; onChange: (basic: SecretForm['basic']) => void }) {
    const t = useT();
    const { basic } = form;
    const invalid = problems.credentials !== undefined;
    return (
        <div className="dlg-form">
            <div className="dlg-field">
                <label htmlFor="sc-basic-user" className="dlg-label">{t('panels:dataEditor.docker.username')} <span className="dlg-label__hint">{KEY.username}</span></label>
                <InputText id="sc-basic-user" value={basic.username} onChange={(e) => onChange({ ...basic, username: e.target.value })} autoComplete={NO_AUTOFILL} invalid={invalid} />
            </div>
            <div className="dlg-field">
                <label htmlFor="sc-basic-pass" className="dlg-label">{t('panels:dataEditor.docker.password')} <span className="dlg-label__hint">{KEY.password}</span></label>
                <SecretInput id="sc-basic-pass" value={basic.password} onChange={(password) => onChange({ ...basic, password })} invalid={invalid} />
            </div>
            {invalid && <p className="dlg-error">{t('panels:secretCreate.basic.required')}</p>}
        </div>
    );
}

export function SshAuthFields({ form, problems, onChange }: { form: SecretForm; problems: FormProblems; onChange: (ssh: SecretForm['ssh']) => void }) {
    const t = useT();
    return (
        <div className="dlg-form">
            <PemField id="sc-ssh-key" label={t('panels:secretCreate.ssh.key')} hint={KEY.ssh} value={form.ssh.key} masked
                invalid={problems.sshKey !== undefined} onChange={(key) => onChange({ ...form.ssh, key })} />
        </div>
    );
}
