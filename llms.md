Gleam Upload puts files on Arweave. Connect a Gleam wallet, drop one or more
files and upload them. Files of 100 KB or less upload free through
up.arweave.net as ANS-104 data items; larger files are L1 transactions paid in
AR from the wallet. Every signature goes through `window.gleam`. The My uploads
page (`uploads`) lists the connected wallet's past uploads, read from Arweave.

Using the uploader: drop files (or choose them), optionally give each a title,
and open Advanced to add a license and custom tags applied to the whole batch.
Every file is tagged Content-Type, App-Name "Gleam Upload", and Title and
License when set. Review shows each file's price and the total, then Gleam asks
for one approval for all the free files and one approval per paid file. Each
file's link is https://arweave.net/<id>: free files are served in about 10
seconds, paid files confirm in about 20 minutes. A file the upload service
didn't confirm is marked "Not confirmed"; check its link before uploading it
again, or you may pay twice.

Pricing: free for each file of 100 KB or less; a larger file costs AR, paid
once from the uploader's Gleam wallet, shown before signing. Uploads are
permanent: nobody can change or delete them. Gleam is the only wallet the site
signs with (get it at https://gleamwallet.app/download).
