import { useEffect } from 'react';
import { Button } from 'primereact/button';
import type { Toast } from '../../shared/Toast';
import { VscAdd } from 'react-icons/vsc';
import { useTabContext } from '../../../contexts/TabContext';
import { useT } from '../../../i18n/useT';
import { TOAST_LIFE } from '../../../lib/toast';
import { onSecretCreated } from './createdEvent';

/**
 * Opens the new-Secret tab, and reports the Secret it created in the list's
 * own toast, since that tab closes itself once it is done.
 */
export default function NewSecretButton({ clusterName, referencePanel, reload, toastRef }: {
    clusterName: string;
    referencePanel: string;
    reload: () => Promise<void>;
    toastRef: React.RefObject<Toast>;
}) {
    const t = useT();
    const { openSecretCreate } = useTabContext();

    useEffect(() => onSecretCreated((d) => {
        if (d.clusterName !== clusterName) return;
        toastRef.current?.show({ severity: 'success', summary: t('panels:secretCreate.created', { name: `${d.namespace}/${d.name}` }), life: TOAST_LIFE.success });
        void reload();
    }), [clusterName, reload, toastRef, t]);

    return (
        <Button label={t('resources:secret.create')} icon={<VscAdd size={16} />} size="small"
            onClick={() => openSecretCreate({ clusterName, referencePanel })} />
    );
}
