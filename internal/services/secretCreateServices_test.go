package services_k8sclient

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"testing"

	"kube-ins/internal/models"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func TestCreateSecretKeepsTypeMetadataAndBinaryValues(t *testing.T) {
	keystore := []byte{0xfe, 0xed, 0x00, 0x80, 0xff}
	client := fake.NewSimpleClientset()
	d := models.SecretDraft{
		Namespace: "ns", Name: "web-tls", Type: "kubernetes.io/tls",
		Entries: []models.DataEntry{
			{Key: "tls.crt", Value: b64("CERT")},
			{Key: "tls.key", Value: b64("KEY")},
			{Key: "keystore.p12", Value: base64.StdEncoding.EncodeToString(keystore), Binary: true},
		},
		Labels:      map[string]string{"app": "web"},
		Annotations: map[string]string{"owner": "team-a"},
	}
	if err := CreateSecret(d, false, client); err != nil {
		t.Fatal(err)
	}
	s, err := client.CoreV1().Secrets("ns").Get(context.Background(), "web-tls", metav1.GetOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if s.Type != corev1.SecretTypeTLS {
		t.Fatalf("type = %q", s.Type)
	}
	if string(s.Data["tls.crt"]) != "CERT" || string(s.Data["tls.key"]) != "KEY" {
		t.Fatalf("data = %v", s.Data)
	}
	if !bytes.Equal(s.Data["keystore.p12"], keystore) {
		t.Fatalf("binary value changed: %v", s.Data["keystore.p12"])
	}
	if s.Labels["app"] != "web" || s.Annotations["owner"] != "team-a" {
		t.Fatalf("metadata = %v / %v", s.Labels, s.Annotations)
	}
}

func TestCreateSecretDefaultsToOpaque(t *testing.T) {
	client := fake.NewSimpleClientset()
	if err := CreateSecret(models.SecretDraft{Namespace: "ns", Name: "s", Entries: []models.DataEntry{{Key: "a", Value: b64("1")}}}, false, client); err != nil {
		t.Fatal(err)
	}
	s, _ := client.CoreV1().Secrets("ns").Get(context.Background(), "s", metav1.GetOptions{})
	if s.Type != corev1.SecretTypeOpaque {
		t.Fatalf("type = %q", s.Type)
	}
}

func TestCreateSecretDryRunSendsDryRunAll(t *testing.T) {
	client := fake.NewSimpleClientset()
	if err := CreateSecret(models.SecretDraft{Namespace: "ns", Name: "s"}, true, client); err != nil {
		t.Fatal(err)
	}
	var create k8stesting.CreateActionImpl
	found := false
	for _, a := range client.Actions() {
		if c, ok := a.(k8stesting.CreateActionImpl); ok {
			create, found = c, true
		}
	}
	if !found {
		t.Fatalf("no create action: %v", client.Actions())
	}
	if len(create.CreateOptions.DryRun) != 1 || create.CreateOptions.DryRun[0] != metav1.DryRunAll {
		t.Fatalf("dry run = %v", create.CreateOptions.DryRun)
	}
}

func TestCreateSecretReportsAnExistingName(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "s", Namespace: "ns"}})
	err := CreateSecret(models.SecretDraft{Namespace: "ns", Name: "s"}, false, client)
	if !errors.Is(err, ErrDataExists) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateSecretValidatesNameKeysAndMetadata(t *testing.T) {
	cases := map[string]models.SecretDraft{
		"name":       {Namespace: "ns", Name: "Not_Valid"},
		"key":        {Namespace: "ns", Name: "s", Entries: []models.DataEntry{{Key: "bad key", Value: b64("x")}}},
		"duplicate":  {Namespace: "ns", Name: "s", Entries: []models.DataEntry{{Key: "a", Value: b64("1")}, {Key: "a", Value: b64("2")}}},
		"base64":     {Namespace: "ns", Name: "s", Entries: []models.DataEntry{{Key: "a", Value: "%%%"}}},
		"label":      {Namespace: "ns", Name: "s", Labels: map[string]string{"bad key!": "v"}},
		"annotation": {Namespace: "ns", Name: "s", Annotations: map[string]string{"bad key!": "v"}},
	}
	for name, d := range cases {
		t.Run(name, func(t *testing.T) {
			err := CreateSecret(d, false, fake.NewSimpleClientset())
			if !errors.Is(err, ErrDataInvalid) {
				t.Fatalf("err = %v", err)
			}
		})
	}
	if err := CreateSecret(models.SecretDraft{Name: "s"}, false, fake.NewSimpleClientset()); !errors.Is(err, errNamespaceNameRequired) {
		t.Fatalf("missing namespace: %v", err)
	}
}
