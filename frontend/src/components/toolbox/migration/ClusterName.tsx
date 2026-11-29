import { useClusterColor } from '../../../stores/clusterColorStore';
import ClusterMark from '../../cluster/ClusterMark';

/** A cluster's name with its colour, so two clusters cannot be mistaken for each other. */
export default function ClusterName({ name }: { name: string }) {
    const color = useClusterColor(name);
    return (
        <span className="mig-cluster">
            <ClusterMark color={color} />
            {name}
        </span>
    );
}
