package services_k8sclient

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"kube-ins/internal/models"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apivalidation "k8s.io/apimachinery/pkg/api/validation"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	metav1validation "k8s.io/apimachinery/pkg/apis/meta/v1/validation"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/apimachinery/pkg/util/validation/field"
	"k8s.io/client-go/kubernetes"
)

// ErrDataExists is creating an object under a name that is already taken.
var ErrDataExists = errors.New("an object with this name already exists")

// CreateSecret creates (or, with dryRun, only has the API server check) the
// Secret the create form describes. Values are decoded by the same rules the
// editor's save uses, so a binary file reaches the cluster byte for byte.
//
// The type-specific rules (tls.crt and tls.key for kubernetes.io/tls, valid
// JSON for dockerconfigjson, …) are left to the API server, whose dry run
// reports them; only what it checks less strictly than the form, an empty
// value, is caught by the form itself.
func CreateSecret(d models.SecretDraft, dryRun bool, client kubernetes.Interface) error {
	if d.Namespace == "" || d.Name == "" {
		return errNamespaceNameRequired
	}
	if msgs := validation.IsDNS1123Subdomain(d.Name); len(msgs) > 0 {
		return fmt.Errorf("%w: name %q: %s", ErrDataInvalid, d.Name, strings.Join(msgs, "; "))
	}
	if errs := metav1validation.ValidateLabels(d.Labels, field.NewPath("labels")); len(errs) > 0 {
		return fmt.Errorf("%w: %s", ErrDataInvalid, errs.ToAggregate().Error())
	}
	if errs := apivalidation.ValidateAnnotations(d.Annotations, field.NewPath("annotations")); len(errs) > 0 {
		return fmt.Errorf("%w: %s", ErrDataInvalid, errs.ToAggregate().Error())
	}
	data, binary, err := decodeEntries(dataKindSecret, d.Entries)
	if err != nil {
		return err
	}

	secretType := corev1.SecretType(d.Type)
	if secretType == "" {
		secretType = corev1.SecretTypeOpaque
	}
	s := &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: d.Name, Namespace: d.Namespace, Labels: d.Labels, Annotations: d.Annotations},
		Type:       secretType,
		Data:       map[string][]byte{},
	}
	for k, v := range data {
		s.Data[k] = v
	}
	for k, v := range binary {
		s.Data[k] = v
	}

	opts := metav1.CreateOptions{}
	if dryRun {
		opts.DryRun = []string{metav1.DryRunAll}
	}
	ctx, cancel := context.WithTimeout(context.Background(), dataTimeout)
	defer cancel()
	if _, err := client.CoreV1().Secrets(d.Namespace).Create(ctx, s, opts); err != nil {
		if apierrors.IsAlreadyExists(err) {
			return fmt.Errorf("%w: %v", ErrDataExists, err)
		}
		return err
	}
	return nil
}
