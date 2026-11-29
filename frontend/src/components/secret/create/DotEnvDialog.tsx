import { useMemo, useState } from 'react';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { InputTextarea } from 'primereact/inputtextarea';
import { VscAdd, VscClose, VscCloudUpload } from 'react-icons/vsc';
import { useT } from '../../../i18n/useT';
import { bytesToText } from '../../shared/dataEditor/dataEditorModel';
import { pickFile } from '../../shared/dataEditor/ValuePane';
import { parseDotEnv } from './secretCreateModel';

const NO_AUTOFILL = 'off';
const ENV_EXAMPLE = 'DB_HOST=localhost\nDB_PASSWORD="s3cret"';

/**
 * Pastes or loads a .env file and splits its KEY=VALUE lines into keys. Lines
 * it cannot read are named by number rather than guessed at.
 */
export default function DotEnvDialog({ visible, onHide, onImport }: {
    visible: boolean;
    onHide: () => void;
    onImport: (entries: { key: string; value: string }[]) => void;
}) {
    const t = useT();
    const [text, setText] = useState('');
    const [fileError, setFileError] = useState(false);
    const parsed = useMemo(() => parseDotEnv(text), [text]);

    const close = () => {
        setText('');
        setFileError(false);
        onHide();
    };

    const load = async () => {
        const file = await pickFile();
        if (!file) return;
        const content = bytesToText(file.bytes);
        setFileError(content === null);
        if (content !== null) setText(content);
    };

    const footer = (
        <div className="dlg-actions">
            <Button label={t('action.cancel')} icon={<VscClose size={16} />} text onClick={close} />
            <Button label={t('panels:secretCreate.env.add', { count: parsed.entries.length })} icon={<VscAdd size={16} />}
                disabled={parsed.entries.length === 0}
                onClick={() => { onImport(parsed.entries); close(); }} />
        </div>
    );

    return (
        <Dialog header={t('panels:secretCreate.env.title')} visible={visible} onHide={close} modal className="sc-env-dialog" footer={footer}>
            <div className="dlg-form">
                <div className="dlg-field">
                    <label htmlFor="sc-env-text" className="dlg-label">{t('panels:secretCreate.env.label')}</label>
                    <InputTextarea id="sc-env-text" value={text} onChange={(e) => setText(e.target.value)} rows={10}
                        spellCheck={false} autoComplete={NO_AUTOFILL} className="cell-mono" placeholder={ENV_EXAMPLE} />
                </div>
                <div>
                    <Button label={t('panels:secretCreate.env.fromFile')} icon={<VscCloudUpload size={14} />} outlined size="small" onClick={() => void load()} />
                </div>
                {fileError && <p className="dlg-error">{t('panels:secretCreate.env.notText')}</p>}
                {text.trim() !== '' && (
                    <p className="dlg-note">{t('panels:secretCreate.env.found', { count: parsed.entries.length })}</p>
                )}
                {parsed.badLines.length > 0 && (
                    <p className="dlg-error">{t('panels:secretCreate.env.badLines', { lines: parsed.badLines.join(', ') })}</p>
                )}
                <p className="dlg-note">{t('panels:secretCreate.env.replaceNote')}</p>
            </div>
        </Dialog>
    );
}
