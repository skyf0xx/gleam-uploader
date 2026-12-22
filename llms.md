Gleam Uploader puts files on Arweave. Connect a Gleam wallet, drop one or more
files and upload them. Files of 100 KB or less upload free through
up.arweave.net as ANS-104 data items; larger files are packed into one ANS-104
bundle carried by a single L1 transaction, paid in AR from the wallet. Every signature goes through `window.gleam`. The My uploads
page (`uploads`) lists the connected wallet's past uploads, read from Arweave.

Using the uploader: drop files (or choose them), edit each title (it defaults
to a readable form of the file name), and open Advanced to add a license (CC,
UDL with its terms, or all rights reserved) and custom tags for the whole batch.
Every file is tagged Content-Type, App-Name "Gleam Upload", App-Version, Type
"file", File-Name, Title, Unix-Time, and License when set. Gleam asks for one
approval to sign every file, and one more for the transaction that carries the
paid files. Each
file's link is https://arweave.net/<id>: free files are served in about 10
seconds, paid files confirm in about 20 minutes. A file the upload service
didn't confirm is marked "Not confirmed"; check its link before uploading it
again, or you may pay twice.

Pricing: free for each file of 100 KB or less; a larger file costs AR, paid
once from the uploader's Gleam wallet, shown before signing. Uploads are
permanent: nobody can change or delete them. Gleam is the only wallet the site
signs with (get it at https://gleamwallet.app/download).

My uploads (`uploads`): once Gleam is connected, the page lists every file the
wallet uploaded with Gleam Uploader, newest first, 20 at a time. It asks
arweave.net GraphQL (https://arweave.net/graphql) for transactions owned by the
wallet's address with the tag App-Name "Gleam Upload", free and paid alike, and
reads Title, File-Name, Unix-Time and the block time from each result. A row
with no block yet is marked Pending and links to https://arweave.net/<id>. A
confirmed row links to its short offset address, https://<offset>.arweave.net/,
from the offset headers of a HEAD on https://arweave.net/~arweave@2.9/raw=<id>.
