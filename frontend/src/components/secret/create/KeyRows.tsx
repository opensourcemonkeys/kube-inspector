import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { VscAdd, VscCloudUpload, VscFileCode, VscTrash } from 'react-icons/vsc';
import { useT } from '../../../i18n/useT';
import RowAction from '../../shared/RowAction';
import { byteSize, fileToValue, nextEntryId, type Entry } from '../../shared/dataEditor/dataEditorModel';
import { formatBytes, pickFile } from '../../shared/dataEditor/ValuePane';
import MaskedTextarea from './MaskedTextarea';
import { rowProblem } from './secretCreateModel';

/**
 * Key/value rows: the body of an Opaque or custom-type Secret, and the
 * "extra keys" of a typed one. A text value is edited in place; a binary one
 * (a keystore) is a file, shown by its size and only ever replaced whole.
 */
export default function KeyRows({ title, hint, rows, reserved, onChange, onAddFiles, onImportEnv }: {
    title: string;
    hint?: string;
    rows: Entry[];
    reserved: readonly string[];
    onChange: (rows: Entry[]) => void;
    onAddFiles: () => void;
    onImportEnv: () => void;
}) {
    const t = useT();
    const patch = (id: number, p: Partial<Entry>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));

    const replaceFromFile = async (id: number) => {
        const file = await pickFile();
        if (file) patch(id, fileToValue(file.bytes));
    };

    return (
        <section className="sc-section">
            <div className="sc-section__head">
                <h4 className="sc-section__title">{title}</h4>
                <div className="sc-section__actions">
                    <Button label={t('panels:dataEditor.addKey')} icon={<VscAdd size={14} />} text size="small"
                        onClick={() => onChange([...rows, { id: nextEntryId(), key: '', value: '', binary: false }])} />
                    <Button label={t('panels:secretCreate.addFiles')} icon={<VscCloudUpload size={14} />} text size="small" onClick={onAddFiles} />
                    <Button label={t('panels:secretCreate.env.open')} icon={<VscFileCode size={14} />} text size="small" onClick={onImportEnv} />
                </div>
            </div>
            {hint && <p className="dlg-note">{hint}</p>}
            {rows.length === 0 ? (
                <p className="sc-rows__empty">{t('panels:secretCreate.noKeys')}</p>
            ) : (
                <ul className="sc-rows">
                    {rows.map((r) => {
                        const problem = rowProblem(r, rows, reserved);
                        const keyId = `sc-key-${r.id}`;
                        return (
                            <li key={r.id} className="sc-row">
                                <div className="sc-row__key">
                                    <label className="sr-only" htmlFor={keyId}>{t('panels:dataEditor.keyName')}</label>
                                    <InputText id={keyId} value={r.key} onChange={(e) => patch(r.id, { key: e.target.value })}
                                        placeholder={t('panels:dataEditor.keyPlaceholder')} invalid={problem !== null} className="cell-mono" />
                                    {problem && <p className="dlg-error">{t(`panels:dataEditor.problem.${problem}`)}</p>}
                                </div>
                                <div className="sc-row__value">
                                    {r.binary ? (
                                        <p className="sc-row__file">{t('panels:dataEditor.binaryValue', { size: formatBytes(byteSize(r)) })}</p>
                                    ) : (
                                        <MaskedTextarea value={r.value} onChange={(value) => patch(r.id, { value })} rows={1} />
                                    )}
                                </div>
                                <div className="sc-row__actions">
                                    <RowAction icon={<VscCloudUpload size={15} />} label={t('panels:dataEditor.replaceFromFile')} onClick={() => void replaceFromFile(r.id)} />
                                    <RowAction icon={<VscTrash size={15} />} label={t('panels:dataEditor.remove')} severity="danger"
                                        onClick={() => onChange(rows.filter((x) => x.id !== r.id))} />
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
