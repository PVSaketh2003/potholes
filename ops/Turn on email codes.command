#!/bin/bash
# Double-click me: sets up the emailed sign-in codes on the public site.
"$(cd "$(dirname "$0")" && pwd)/stack.sh" online
echo; read -rp "Press Return to close. "
