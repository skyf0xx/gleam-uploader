Gleam Files keeps a Gleam wallet's files on Arweave, in folders and albums.
Connect Gleam to open them, or drop files to upload. Files of 100 KB or less upload free through
up.arweave.net as ANS-104 data items; larger files are packed into one ANS-104
bundle carried by a single L1 transaction, paid in AR from the wallet. Every signature goes through `window.gleam`. The My uploads
page (`uploads`) lists the connected wallet's past uploads, read from Arweave.

Files (`files`): shows every file the wallet uploaded, in folders. A folder that
is mostly photos shows as an album, any other as a list. Select files to move, rename or hide them, or drag them onto a folder.
Changes collect in a bar and are saved together with one Gleam approval, free.
Hidden files are listed under Hidden and can be shown again. Nothing is ever
deleted, and folder and file names are public.

Sharing a folder: Share, inside an open folder, copies a link of the form
`files#share=<address>.<folderId>` (a third part, `.<folderId>`, names a folder
inside it). It opens a read-only view of that folder and the folders in it, with
no wallet, built from the address's newest saved copy of the folder index, so
it follows later saves. Hidden files are left out. Unsaved changes must be saved
before sharing. The link reveals the wallet address, every file of that wallet
is public on Arweave anyway, and the link can't be revoked. To read a shared
folder yourself, query arweave.net GraphQL for that owner: the index (below) and
the transactions tagged App-Name "Gleam Files".

The folder index: folders live in a small JSON file on Arweave, not in a
process. Each save posts a new copy, signed by the wallet, tagged App-Name
"Gleam Files Index", Type "index", Seq and Unix-Time. The copy with the highest
Seq wins (then the latest savedAt). Its shape:
{"v":1,"seq":3,"prev":"<id of the copy it replaced, or null>","savedAt":<unix
seconds>,"folders":[{"id":"ab12","name":"Coast trip","parent":""}],"files":
{"<file id>":{"in":"ab12","name":"Sunset","hidden":true}}}. A parent or `in` of
"" is the top level. A file with no `in` sits in the folder its Folder tag
names, or at the top level. The copy is gzip-compressed (Content-Type
application/gzip) once it passes 95 KB. To change the index, read the newest
copy first and keep the fields you don't know.

Using the uploader (the landing page, or Upload inside a folder in Files): drop files (or choose them), edit each title (it defaults
to a readable form of the file name), and open Advanced to add a license (CC,
UDL with its terms, or all rights reserved) and custom tags for the whole batch.
Every file is tagged Content-Type, App-Name "Gleam Files", App-Version, Type
"file", File-Name, Title, Unix-Time, License when set, and Folder when uploaded into a folder. Gleam asks for one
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
