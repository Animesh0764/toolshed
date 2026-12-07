/** Kubernetes reference data used by the validator. */

/** The current stable apiVersion for built-in kinds. */
export const STABLE: Record<string, string[]> = {
  Pod: ["v1"],
  Service: ["v1"],
  ConfigMap: ["v1"],
  Secret: ["v1"],
  Namespace: ["v1"],
  ServiceAccount: ["v1"],
  PersistentVolumeClaim: ["v1"],
  PersistentVolume: ["v1"],
  LimitRange: ["v1"],
  ResourceQuota: ["v1"],
  Deployment: ["apps/v1"],
  StatefulSet: ["apps/v1"],
  DaemonSet: ["apps/v1"],
  ReplicaSet: ["apps/v1"],
  Job: ["batch/v1"],
  CronJob: ["batch/v1"],
  Ingress: ["networking.k8s.io/v1"],
  IngressClass: ["networking.k8s.io/v1"],
  NetworkPolicy: ["networking.k8s.io/v1"],
  HorizontalPodAutoscaler: ["autoscaling/v2", "autoscaling/v1"],
  PodDisruptionBudget: ["policy/v1"],
  Role: ["rbac.authorization.k8s.io/v1"],
  ClusterRole: ["rbac.authorization.k8s.io/v1"],
  RoleBinding: ["rbac.authorization.k8s.io/v1"],
  ClusterRoleBinding: ["rbac.authorization.k8s.io/v1"],
  StorageClass: ["storage.k8s.io/v1"],
  CustomResourceDefinition: ["apiextensions.k8s.io/v1"],
};

/** Removed API versions: "group/version Kind" → Kubernetes minor version that removed it. From the Kubernetes deprecated API migration guide. */
export const REMOVED: { apiVersion: string; kinds: string[] | "*"; removedIn: number; note?: string }[] = [
  {
    apiVersion: "extensions/v1beta1",
    kinds: ["Deployment", "DaemonSet", "ReplicaSet", "NetworkPolicy", "PodSecurityPolicy"],
    removedIn: 16,
  },
  { apiVersion: "apps/v1beta1", kinds: "*", removedIn: 16 },
  { apiVersion: "apps/v1beta2", kinds: "*", removedIn: 16 },
  { apiVersion: "extensions/v1beta1", kinds: ["Ingress"], removedIn: 22 },
  { apiVersion: "networking.k8s.io/v1beta1", kinds: ["Ingress", "IngressClass"], removedIn: 22 },
  { apiVersion: "rbac.authorization.k8s.io/v1beta1", kinds: "*", removedIn: 22 },
  { apiVersion: "apiextensions.k8s.io/v1beta1", kinds: "*", removedIn: 22 },
  { apiVersion: "storage.k8s.io/v1beta1", kinds: ["CSIDriver", "CSINode", "StorageClass", "VolumeAttachment"], removedIn: 22 },
  { apiVersion: "batch/v1beta1", kinds: ["CronJob"], removedIn: 25 },
  { apiVersion: "policy/v1beta1", kinds: ["PodDisruptionBudget"], removedIn: 25 },
  {
    apiVersion: "policy/v1beta1",
    kinds: ["PodSecurityPolicy"],
    removedIn: 25,
    note: "PodSecurityPolicy has no replacement API; use Pod Security Admission.",
  },
  { apiVersion: "autoscaling/v2beta1", kinds: ["HorizontalPodAutoscaler"], removedIn: 25 },
  { apiVersion: "discovery.k8s.io/v1beta1", kinds: ["EndpointSlice"], removedIn: 25 },
  { apiVersion: "autoscaling/v2beta2", kinds: ["HorizontalPodAutoscaler"], removedIn: 26 },
];

export const WORKLOADS = new Set(["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Pod"]);

/** DNS-1123 subdomain: most object names. */
export const DNS1123_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
/** DNS-1123 label: container names, port names (max 63). */
export const DNS1123_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
/** DNS-1035 label: Service names (must start with a letter). */
export const DNS1035_LABEL = /^[a-z]([-a-z0-9]*[a-z0-9])?$/;
/** Label values: empty or ≤63 chars, alphanumeric at both ends, -_. inside. */
export const LABEL_VALUE = /^(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?$/;
/** Label keys: optional DNS subdomain prefix + "/" + name (≤63). */
export const LABEL_NAME = /^([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9]$/;

/** Kinds whose names must be DNS-1035 labels. */
export const DNS1035_KINDS = new Set(["Service"]);
/** Kinds whose names must be DNS-1123 labels (≤63, no dots). */
export const DNS1123_LABEL_KINDS = new Set(["Namespace"]);
