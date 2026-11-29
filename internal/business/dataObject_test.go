package business

import (
	"errors"
	"fmt"
	"testing"

	services "kube-ins/internal/services"
)

func TestSaveResultCodes(t *testing.T) {
	cases := []struct {
		err  error
		code string
	}{
		{nil, ""},
		{fmt.Errorf("%w: x", services.ErrDataConflict), "conflict"},
		{services.ErrDataImmutable, "immutable"},
		{fmt.Errorf("%w: key", services.ErrDataInvalid), "invalid"},
		{fmt.Errorf("%w: taken", services.ErrDataExists), "exists"},
		{errors.New("admission webhook denied"), "rejected"},
	}
	for _, c := range cases {
		res := saveResult(c.err)
		if res.Code != c.code {
			t.Errorf("saveResult(%v).Code = %q, want %q", c.err, res.Code, c.code)
		}
		if c.err != nil && res.Message != c.err.Error() {
			t.Errorf("saveResult(%v).Message = %q", c.err, res.Message)
		}
	}
}
