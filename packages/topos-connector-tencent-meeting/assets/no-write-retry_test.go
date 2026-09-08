package rest_proxy

import (
  "context"
  "net/http"
  "net/http/httptest"
  "strings"
  "sync/atomic"
  "testing"
  "time"
  "tmeet/internal"
  "tmeet/internal/common"
  "tmeet/internal/config"
  "tmeet/internal/core/serializable"
  "tmeet/internal/core/thttp"
)

// 真实 HTTP 服务已经接收写入，却返回超时；业务请求必须只到达一次。
func TestToposWriteTimeoutDoesNotRetry(t *testing.T) {
  for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
    t.Run(method, func(t *testing.T) {
      var count atomic.Int32
      server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        count.Add(1)
        w.WriteHeader(http.StatusGatewayTimeout)
      }))
      defer server.Close()
      client, err := thttp.NewClient(strings.TrimPrefix(server.URL, "http://"), thttp.WithProtocol("http"), thttp.WithSerializer(serializable.DefaultSerializer))
      if err != nil { t.Fatal(err) }
      instance := &internal.Tmeet{RestClient:client, SystemInfo:&common.SystemInfo{}, UserConfig:&config.UserConfig{OpenId:"test-user", AccessToken:"test-token", Expires:time.Now().Add(time.Hour).Unix()}}
      _, err = RequestProxy(context.Background(), method, instance, &thttp.Request{ApiURI:"/v1/meetings", Body:map[string]interface{}{"subject":"测试会议"}})
      if err == nil { t.Fatal("超时不得作为成功结果") }
      if count.Load() != 1 { t.Fatalf("写请求发送了 %d 次，期望 1 次", count.Load()) }
    })
  }
}
