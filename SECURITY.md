# Security

Did you find a security problem? Please do not write about it in a public issue.
Go to the Security tab of this repository and click "Report a vulnerability".
If you do not see this button, open an issue and ask for a private contact. Do not write the details there.

Only the newest version gets fixes.

## Good to know

- The program listens on 127.0.0.1 only. Reading needs no password: other users of the same computer can open the page, choose any cluster in your kubeconfig and read it. Do not run the program on a shared computer.
- An error message can show the address of the API server.
- It is read-only, unless you start it with `-allow-write CONTEXT`.
- At each start the program makes a new key and prints an address with it (`#key=...`). Only a tab that was opened with this address can change something, or see hidden values. The key alone allows no change: `-allow-write` is needed too. Do not share the address.
- Secrets are never read. In the YAML of other objects, and in ConfigMaps, you see `<hidden>` for values that can be a password: environment, arguments, commands, annotations and ConfigMap data. Click "Show values" to see them. This works only in a tab with the key. The page forgets the values when you leave the tab, the object or the cluster.
- The YAML shows the names of the Secrets that an object uses, for example in `secretKeyRef` or in the TLS part of an Ingress. It never shows what is in them.
- Logs can have passwords in them. The page shows logs as they are.
- To read YAML and ConfigMaps, your user needs the right to get the object, and to list ConfigMaps. To close, open or empty a node, it needs to patch nodes and to create `pods/eviction`. The complete list is in README.md. Give only the rights that you need. For example, a user who may patch a node can stop new pods on it.
