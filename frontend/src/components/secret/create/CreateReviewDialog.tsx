import { useEffect, useMemo, useState } from 'react';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { VscCheck, VscClose } from 'react-icons/vsc';
import { CreateSecret } from '../../../../wailsjs/go/controller_app/App';
import type { models } from '../../../../wailsjs/go/models';
import { useT } from '../../../i18n/useT';
import { errText } from '../../../lib/errText';
import StatusLamp from '../../shared/StatusLamp';
import { byteSize } from '../../shared/dataEditor/dataEditorModel';
import { formatBytes } from '../../shared/dataEditor/ValuePane';

type Phase =
    | { step: 'checking' }
    | { step: 'ready' }
    | { step: 'failed'; code: string; message: string }
    | { step: 'creating' };

/** The DataSaveResult codes the dialog words itself; anything else is the API server's refusal. */
const codeKey = (code: string) => (['exists', 'invalid'] as const).find((c) => c === code) ?? 'rejected';

/**
 * The one way the Secret is created: the API server dry-runs exactly the
 * create first, and Create stays off until that passes. Values are never
 * shown here, only the keys and their sizes.
 */
export default function CreateReviewDialog({ visible, onHide, clusterName, draft, onCreated }: {
    visible: boolean;
    onHide: () => void;
    clusterName: string;
    draft: models.SecretDraft;
    onCreated: () => void;
}) {
    const t = useT();
    const [phase, setPhase] = useState<Phase>({ step: 'checking' });

    useEffect(() => {
        if (!visible) return;
        let stale = false;
        setPhase({ step: 'checking' });
        CreateSecret(clusterName, draft, true)
            .then((r) => { if (!stale) setPhase(r.code ? { step: 'failed', code: r.code, message: r.message } : { step: 'ready' }); })
            .catch((e) => { if (!stale) setPhase({ step: 'failed', code: 'error', message: errText(e) }); });
        return () => { stale = true; };
        // The draft cannot change while this modal is open.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    const create = async () => {
        setPhase({ step: 'creating' });
        try {
            const r = await CreateSecret(clusterName, draft, false);
            if (r.code) {
                setPhase({ step: 'failed', code: r.code, message: r.message });
                return;
            }
            onCreated();
        } catch (e) {
            setPhase({ step: 'failed', code: 'error', message: errText(e) });
        }
    };

    const keys = useMemo(
        () => [...draft.entries].sort((a, b) => a.key.localeCompare(b.key)),
        [draft.entries],
    );
    const labelCount = Object.keys(draft.labels ?? {}).length;
    const annotationCount = Object.keys(draft.annotations ?? {}).length;

    const footer = (
        <div className="dlg-actions">
            <Button label={t('action.cancel')} icon={<VscClose size={16} />} text onClick={onHide} disabled={phase.step === 'creating'} />
            <Button label={t('panels:secretCreate.review.create')} icon={<VscCheck size={16} />} loading={phase.step === 'creating'}
                disabled={phase.step !== 'ready'} onClick={() => void create()} />
        </div>
    );

    return (
        <Dialog header={t('panels:secretCreate.review.title', { name: `${draft.namespace}/${draft.name}` })} visible={visible}
            onHide={() => { if (phase.step !== 'creating') onHide(); }} className="de-review-dialog de-review-dialog--small" modal footer={footer}>
            <div className="dlg-form">
                <div>
                    {phase.step === 'checking' && <StatusLamp tone="idle" label={t('panels:dataEditor.review.checking')} />}
                    {phase.step === 'ready' && <StatusLamp tone="ok" label={t('panels:dataEditor.review.checked')} />}
                    {phase.step === 'creating' && <StatusLamp tone="idle" label={t('panels:secretCreate.review.creating')} />}
                    {phase.step === 'failed' && (
                        <>
                            <StatusLamp tone="err" label={t(`panels:secretCreate.review.code.${codeKey(phase.code)}`)} />
                            {phase.message && <p className="dlg-error">{phase.message}</p>}
                        </>
                    )}
                </div>
                <dl className="dlg-facts">
                    <dt>{t('resources:column.namespace')}</dt><dd className="dlg-facts__mono">{draft.namespace}</dd>
                    <dt>{t('resources:column.name')}</dt><dd className="dlg-facts__mono">{draft.name}</dd>
                    <dt>{t('resources:column.type')}</dt><dd className="dlg-facts__mono">{draft.type}</dd>
                    <dt>{t('panels:secretCreate.meta.labels')}</dt><dd>{labelCount}</dd>
                    <dt>{t('panels:secretCreate.meta.annotations')}</dt><dd>{annotationCount}</dd>
                </dl>
                <div className="dlg-field">
                    <span className="dlg-label">{t('panels:secretCreate.review.keys', { count: keys.length })}</span>
                    {keys.length === 0 ? (
                        <p className="dlg-note">{t('panels:secretCreate.noKeys')}</p>
                    ) : (
                        <ul className="sc-review-keys">
                            {keys.map((e) => (
                                <li key={e.key}>
                                    <span className="cell-mono">{e.key}</span>
                                    <span className="sc-review-keys__size">
                                        {e.binary ? `${t('panels:dataEditor.binary')} · ` : ''}{formatBytes(byteSize({ value: e.value, binary: true }))}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </Dialog>
    );
}
