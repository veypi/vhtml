package vhtml

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/veypi/vigo"
)

func requestRouter(t *testing.T, router vigo.Router, method, target string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, target, nil)
	for key, value := range headers {
		r.Header.Set(key, value)
	}
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	return w
}

func assertHeadMatchesGET(t *testing.T, router vigo.Router, target string, headers map[string]string) {
	t.Helper()
	get := requestRouter(t, router, http.MethodGet, target, headers)
	head := requestRouter(t, router, http.MethodHead, target, headers)
	if get.Code != http.StatusOK || head.Code != get.Code {
		t.Fatalf("%s: GET=%d HEAD=%d", target, get.Code, head.Code)
	}
	if head.Body.Len() != 0 {
		t.Errorf("HEAD %s wrote %d body bytes", target, head.Body.Len())
	}
	for _, key := range []string{"Content-Type", "Cache-Control", "ETag", "Vhtml-Scoped"} {
		if got, want := head.Header().Get(key), get.Header().Get(key); got != want {
			t.Errorf("HEAD %s %s = %q, GET = %q", target, key, got, want)
		}
	}
	if got, want := head.Header().Get("Content-Length"), strconv.Itoa(get.Body.Len()); got != want {
		t.Errorf("HEAD %s Content-Length = %q, GET body = %d", target, got, get.Body.Len())
	}

	etag := get.Header().Get("ETag")
	if etag == "" {
		return
	}
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		withIfNoneMatch := map[string]string{"If-None-Match": etag}
		for key, value := range headers {
			withIfNoneMatch[key] = value
		}
		response := requestRouter(t, router, method, target, withIfNoneMatch)
		if response.Code != http.StatusNotModified || response.Body.Len() != 0 {
			t.Errorf("%s %s with ETag = %d body=%d, want 304/empty", method, target, response.Code, response.Body.Len())
		}
		if got := response.Header().Get("ETag"); got != etag {
			t.Errorf("%s %s ETag = %q, want %q", method, target, got, etag)
		}
		if got, want := response.Header().Get("Cache-Control"), get.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s %s Cache-Control = %q, want %q", method, target, got, want)
		}
	}
}

func TestFrameworkRouterHEAD(t *testing.T) {
	for _, sourceMode := range []bool{false, true} {
		t.Run(fmt.Sprintf("source=%v", sourceMode), func(t *testing.T) {
			router := FrameworkRouter(sourceMode)
			assertHeadMatchesGET(t, router, "/vhtml.min.js", nil)
			assertHeadMatchesGET(t, router, "/vendor/acorn.js", nil)
		})
	}
}

func TestApplicationRouterHEAD(t *testing.T) {
	root := vigo.NewRouter()
	root.Extend("v", Router)
	assertHeadMatchesGET(t, root, "/v/vhtml.min.js", nil)
	assertHeadMatchesGET(t, root, "/v/vendor/acorn.js", nil)
	assertHeadMatchesGET(t, root, "/v/btn.html", nil)
	assertHeadMatchesGET(t, root, "/v/page/index.html", nil)
	intro := requestRouter(t, root, http.MethodGet, "/v/", map[string]string{"Accept": "text/html"})
	if intro.Code != http.StatusOK || !strings.Contains(intro.Body.String(), `\/v/vhtml.min.js`) {
		t.Errorf("intro shell = %d, body %q", intro.Code, intro.Body.String())
	}

	if os.Getenv("debug") == "" {
		manifestRes := requestRouter(t, root, http.MethodGet, "/v/manifest.json", nil)
		if manifestRes.Code != http.StatusOK {
			t.Fatalf("GET /v/manifest.json = %d", manifestRes.Code)
		}
		var manifest moduleManifest
		if err := json.Unmarshal(manifestRes.Body.Bytes(), &manifest); err != nil {
			t.Fatal(err)
		}
		got := manifest.Hashes["vendor/acorn.js"]
		if got == "" {
			t.Fatal("manifest hashes missing vendor/acorn.js")
		}
		target := "/v/vendor/acorn.js?__v=" + got
		assertHeadMatchesGET(t, root, target, nil)
		response := requestRouter(t, root, http.MethodHead, target, nil)
		if cache := response.Header().Get("Cache-Control"); cache != cacheImmutable {
			t.Errorf("file-hash-versioned HEAD Cache-Control = %q, want %q", cache, cacheImmutable)
		}
		stale := requestRouter(t, root, http.MethodHead, "/v/vendor/acorn.js?__v=stale", nil)
		if cache := stale.Header().Get("Cache-Control"); cache != cacheRevalidate {
			t.Errorf("stale-hash HEAD Cache-Control = %q, want %q", cache, cacheRevalidate)
		}
	}

	if os.Getenv("debug") == "" {
		entries, err := distfs.ReadDir("dist")
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, entry := range entries {
			if entry.IsDir() || !contentHashedPath(entry.Name()) {
				continue
			}
			target := "/v/" + entry.Name()
			assertHeadMatchesGET(t, root, target, nil)
			response := requestRouter(t, root, http.MethodHead, target, nil)
			if got := response.Header().Get("Cache-Control"); got != cacheImmutable {
				t.Errorf("content-hashed HEAD Cache-Control = %q, want %q", got, cacheImmutable)
			}
			found = true
			break
		}
		if !found {
			t.Fatal("dist has no content-hashed fixture")
		}
	}
}

func TestWrapUIHEAD(t *testing.T) {
	router := vigo.NewRouter()
	WrapUI(router, uifs)
	assertHeadMatchesGET(t, router, "/root.html", nil)
	assertHeadMatchesGET(t, router, "/", map[string]string{"Accept": browserAcceptForTest})
}
