{{/* Resource names: the release name, or <release>-mongrove when it does not contain "mongrove". */}}
{{- define "mongrove.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "mongrove.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "mongrove.labels" -}}
{{ include "mongrove.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: mongrove
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "mongrove.image" -}}
{{- if .Values.image.digest -}}
{{- printf "%s@%s" .Values.image.repository .Values.image.digest -}}
{{- else -}}
{{- printf "%s:%s" .Values.image.repository (.Values.image.tag | default .Chart.AppVersion) -}}
{{- end -}}
{{- end -}}

{{- define "mongrove.multi" -}}
{{- if gt (int .Values.replicaCount) 1 -}}true{{- end -}}
{{- end -}}

{{/* The Secret the pods read: the chart's own with secret.create, otherwise existingSecret. */}}
{{- define "mongrove.secretName" -}}
{{- if .Values.secret.create -}}
{{- printf "%s-secret" (include "mongrove.fullname" .) -}}
{{- else -}}
{{- .Values.existingSecret -}}
{{- end -}}
{{- end -}}

{{/* With secret.create: the Secret of MONGROVE_SECRET_KEY alone, never changed once created. */}}
{{- define "mongrove.keySecretName" -}}
{{- printf "%s-key" (include "mongrove.fullname" .) -}}
{{- end -}}

{{/* Whether the key's Secret is created by the Job (not with an explicit secret.secretKey). */}}
{{- define "mongrove.keyJob" -}}
{{- if and .Values.secret.create .Values.secret.keyJob (not .Values.secret.secretKey) -}}true{{- end -}}
{{- end -}}

{{/* Runs before install and upgrade; deleted once everything succeeded. */}}
{{- define "mongrove.keyJobHook" -}}
helm.sh/hook: pre-install,pre-upgrade
helm.sh/hook-delete-policy: before-hook-creation,hook-succeeded
{{- end -}}

{{/* The external host name: ingress.host unless the route sets its own. */}}
{{- define "mongrove.routeHost" -}}
{{- .Values.route.host | default .Values.ingress.host -}}
{{- end -}}

{{/* Refuses combinations that cannot work, before anything is applied. */}}
{{- define "mongrove.validate" -}}
{{- if not .Values.config.publicUrl -}}
{{- fail "config.publicUrl is required: the external URL users open, e.g. https://mongrove.example.com" -}}
{{- end -}}
{{- if and (not .Values.secret.create) (not .Values.existingSecret) -}}
{{- fail "existingSecret is required (a Secret with MONGROVE_SECRET_KEY), or set secret.create=true" -}}
{{- end -}}
{{- if hasKey .Values.secret.extra "MONGROVE_SECRET_KEY" -}}
{{- fail "secret.extra cannot set MONGROVE_SECRET_KEY: use secret.secretKey" -}}
{{- end -}}
{{- if and .Values.secret.create .Values.state.enabled (not .Values.secret.stateMongodbUri) -}}
{{- fail "state.enabled with secret.create needs secret.stateMongodbUri" -}}
{{- end -}}
{{- if and .Values.httpRoute.enabled (not .Values.httpRoute.parentRefs) -}}
{{- fail "httpRoute.enabled needs httpRoute.parentRefs: the Gateway to attach to" -}}
{{- end -}}
{{- if and .Values.httpRoute.enabled (not .Values.httpRoute.hostnames) (not .Values.ingress.host) -}}
{{- fail "httpRoute.enabled needs httpRoute.hostnames or ingress.host" -}}
{{- end -}}
{{- if and .Values.route.enabled (not (include "mongrove.routeHost" .)) -}}
{{- fail "route.enabled needs route.host or ingress.host" -}}
{{- end -}}
{{- if and .Values.ingress.enabled (not .Values.ingress.host) -}}
{{- fail "ingress.host is required with ingress.enabled" -}}
{{- end -}}
{{- if and (include "mongrove.multi" .) (not .Values.state.enabled) -}}
{{- fail "replicaCount > 1 needs the shared state database: set state.enabled=true and MONGROVE_STATE_MONGODB_URI in the Secret" -}}
{{- end -}}
{{- if and (eq .Values.config.auth "oidc") (or (not .Values.config.oidc.issuer) (not .Values.config.oidc.clientId)) -}}
{{- fail "config.auth=oidc needs config.oidc.issuer and config.oidc.clientId" -}}
{{- end -}}
{{- end -}}
