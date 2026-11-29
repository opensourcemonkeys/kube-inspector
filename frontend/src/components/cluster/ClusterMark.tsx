import { VscError, VscServer } from 'react-icons/vsc';

/**
 * A cluster's identity colour, as the server icon ClusterModal already shows
 * beside the colour picker. `color` sets it; without one the mark takes the
 * `--dot` its parent sets. `down` dims it and adds an error badge while the
 * connection is lost.
 */
export default function ClusterMark({ color, down }: { color?: string | null; down?: boolean }) {
    return (
        <span className={`cluster-mark${down ? ' cluster-mark--down' : ''}`}
            style={color ? { ['--dot' as string]: color } : undefined}>
            <VscServer className="cluster-mark__icon" aria-hidden="true" />
            {down && <VscError className="cluster-mark__down" aria-hidden="true" />}
        </span>
    );
}
