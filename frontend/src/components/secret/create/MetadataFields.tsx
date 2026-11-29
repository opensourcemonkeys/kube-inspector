import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { VscAdd, VscTrash } from 'react-icons/vsc';
import { useT } from '../../../i18n/useT';
import RowAction from '../../shared/RowAction';
import { nextEntryId } from '../../shared/dataEditor/dataEditorModel';
import type { MetaRow } from './secretCreateModel';

/** Label or annotation rows. Format rules are the API server's; the form only catches a missing or repeated key. */
function MetaRows({ label, addLabel, rows, onChange, invalid }: {
    label: string;
    addLabel: string;
    rows: MetaRow[];
    onChange: (rows: MetaRow[]) => void;
    invalid: boolean;
}) {
    const t = useT();
    const patch = (id: number, p: Partial<MetaRow>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));
    const used = rows.filter((r) => r.key !== '' || r.value !== '');
    const keyBad = (r: MetaRow) => (r.key === '' && r.value !== '') || used.filter((x) => x.key === r.key && r.key !== '').length > 1;

    return (
        <div className="dlg-field">
            <span className="dlg-label">{label}</span>
            {rows.map((r) => (
                <div key={r.id} className="sc-meta-row">
                    <InputText value={r.key} onChange={(e) => patch(r.id, { key: e.target.value })} placeholder={t('panels:secretCreate.meta.key')}
                        aria-label={t('panels:secretCreate.meta.key')} invalid={keyBad(r)} className="cell-mono" />
                    <InputText value={r.value} onChange={(e) => patch(r.id, { value: e.target.value })} placeholder={t('panels:secretCreate.meta.value')}
                        aria-label={t('panels:secretCreate.meta.value')} className="cell-mono" />
                    <RowAction icon={<VscTrash size={15} />} label={t('panels:secretCreate.meta.remove')} severity="danger"
                        onClick={() => onChange(rows.filter((x) => x.id !== r.id))} />
                </div>
            ))}
            {invalid && <p className="dlg-error">{t('panels:secretCreate.meta.invalid')}</p>}
            <div>
                <Button label={addLabel} icon={<VscAdd size={14} />} text size="small"
                    onClick={() => onChange([...rows, { id: nextEntryId(), key: '', value: '' }])} />
            </div>
        </div>
    );
}

export default function MetadataFields({ labels, annotations, onLabels, onAnnotations, labelsInvalid, annotationsInvalid }: {
    labels: MetaRow[];
    annotations: MetaRow[];
    onLabels: (rows: MetaRow[]) => void;
    onAnnotations: (rows: MetaRow[]) => void;
    labelsInvalid: boolean;
    annotationsInvalid: boolean;
}) {
    const t = useT();
    return (
        <div className="dlg-form">
            <MetaRows label={t('panels:secretCreate.meta.labels')} addLabel={t('panels:secretCreate.meta.addLabel')}
                rows={labels} onChange={onLabels} invalid={labelsInvalid} />
            <MetaRows label={t('panels:secretCreate.meta.annotations')} addLabel={t('panels:secretCreate.meta.addAnnotation')}
                rows={annotations} onChange={onAnnotations} invalid={annotationsInvalid} />
        </div>
    );
}
