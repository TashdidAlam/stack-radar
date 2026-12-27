{{- define "labels" -}}
app.kubernetes.io/name: stack-radar
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/* Every pod: not root, and no token of the cluster. */}}
{{- define "pod" -}}
automountServiceAccountToken: false
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .user }}
  runAsGroup: {{ .user }}
  fsGroup: {{ .user }}
  seccompProfile:
    type: RuntimeDefault
{{- end }}

{{- define "container" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: [ALL]
{{- end }}

{{/* What fetcher and matcher get. */}}
{{- define "writer.env" -}}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef: {name: db, key: writer-url}
- name: API_DB_PASSWORD
  valueFrom:
    secretKeyRef: {name: db, key: api-password}
{{- if .Values.sources }}
- name: SOURCES_FILE
  value: /sources/sources.yaml
{{- end }}
{{- end }}

{{- define "writer.mounts" -}}
{{- if .Values.sources }}
volumeMounts:
  - {name: sources, mountPath: /sources, readOnly: true}
{{- end }}
{{- end }}

{{- define "writer.volumes" -}}
{{- if .Values.sources }}
volumes:
  - name: sources
    configMap: {name: sources}
{{- end }}
{{- end }}
