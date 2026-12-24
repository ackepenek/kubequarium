// Kubequarium shows a Kubernetes cluster in the browser.
// It only reads, unless the user names a context with -allow-write, and it only listens on this computer.
package main

import (
	_ "embed"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"time"
)

//go:embed dist/index.html
var page []byte

func main() {
	var allowWrite []string
	kubeconfig := flag.String("kubeconfig", "", "path to a kubeconfig file (default: $KUBECONFIG, then ~/.kube/config)")
	namespace := flag.String("namespace", "", "use only this namespace (default: all)")
	port := flag.Int("port", 7878, "port on 127.0.0.1")
	flag.Func("allow-write", "allow changes in this `context`: scale, restart, delete a pod (can be repeated)", func(name string) error {
		allowWrite = append(allowWrite, name)
		return nil
	})
	flag.Parse()

	k, err := newKube(*kubeconfig, *namespace, allowWrite)
	if err != nil {
		log.Fatal(err)
	}
	handler, err := newHandler(k, page)
	if err != nil {
		log.Fatal(err)
	}
	// The address is fixed on purpose: nobody else on the network may see the cluster.
	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(*port)))
	if err != nil {
		log.Fatal(err)
	}
	address := "http://" + listener.Addr().String()
	if k.key != "" {
		address += "/#key=" + k.key
	}
	fmt.Println("Kubequarium is ready:", address)
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.Serve(listener))
}
