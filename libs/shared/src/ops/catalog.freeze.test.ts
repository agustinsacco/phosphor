import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { isOpName } from '../host-protocol-ops'
import { OP_CATALOG } from './index'
import type { OpArgs, OpContext } from './types'

// name, tier (self/other/credential file), scope (self/other/lane selector), applies,
// ready flag, surface-only, routability, job, paging, SHA-256 of the closed JSON args schema.
const baseline = `
help read self now - - - - - a733adb0de8fac7638ab92d78fb69084762bd3313239e29284d5872d610de0c4
whoami read self now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
policy.show read machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
policy.set never machine now - surface local - - e958c6bedacb9e2519f6491931643e9e4bd9cc5d402918b1bc1e53c3ea443d66
audit.list read machine now - - - - paged 7d167e979107bc853d4b2a0467f2a17c4a7f8d71e733dd8745b930076eee8bac
audit.undo never machine now - surface local - - 8327ffa7f5b8d2809c002729e2063b203e9b420ab7e8fe96b4f1f24fde749f41
confirm.info read machine now - surface local - - 4ce565297bf3e668d0b55b0295a6c19c417ebd6609fd32f7cc07944cbf7932b2
confirm.list read machine now - surface local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
confirm.status read machine now - - - - - 17bd9cb2a6b18bb1290643396d0d118260dc07f41bb8455880163a89716bc5e7
confirm.approve never machine now - surface local - - 17bd9cb2a6b18bb1290643396d0d118260dc07f41bb8455880163a89716bc5e7
confirm.deny never machine now - surface local - - 17bd9cb2a6b18bb1290643396d0d118260dc07f41bb8455880163a89716bc5e7
job.status read machine now - - - - - 1634ceaab91ed7e7eda4c31f30c5b63ecdf5ef814e15adc64c0a6c92423d7ff6
job.list read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
job.cancel lane machine now - - - - - 1634ceaab91ed7e7eda4c31f30c5b63ecdf5ef814e15adc64c0a6c92423d7ff6
lane.controls read self now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
swarm.on lane self next-request - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
swarm.off lane self next-request - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
model.set lane self after-run - - local - - bef0438277ad4a9825b93ff53171acc1c4624d4877464934e31923b39cd00c92
thinking.set lane self after-run - - local - - 6a7d79e1e4d55f0973a1ac605243c1c9f8abad1b15969c978b8d31675c040c8a
lane.rename lane self/other-lane now - - - - - a4166d5e64dd7490b2970a5388533ab4b1d4a3d4e28b27d1ffcaaff2257b3542
lane.pin lane self/other-lane now - - - - - ebd43917f7c5036f11767cefc7198655852010903b8cdc018456aea3ea5507d9
lane.marker lane self/other-lane now - - - - - f9b61ca0e4568606e5bfb945dc97be106a5dde9dd84f8b8e0bf7a517cdba3fe7
pr.track lane self now - - local - - 2579f6ecb63bc84cdca35ec0c3fa667ce68abec42b4042b47db4928003ceec3f
pr.hide lane self now - - local - - 2579f6ecb63bc84cdca35ec0c3fa667ce68abec42b4042b47db4928003ceec3f
pr.clear lane self now - - local - - 2579f6ecb63bc84cdca35ec0c3fa667ce68abec42b4042b47db4928003ceec3f
contextFiles.set lane/never self/other-lane next-request laneContext - local - - dd78653ca0ef406a672138b443adfb33926a8cb1926023504d277e2ec63fd828
lane.compact lane self after-run - - local - - c0a276dc3917cae839ee44430cecad98d4a57e608138f6f81b73cdbd29b21e04
lane.autoCompaction lane self after-run - - local - - 747277e2e03bcd747b9bb8f7d09989bdf7755c2751b18d2260707db4a51e9e04
lane.autoRetry lane self after-run - - local - - 747277e2e03bcd747b9bb8f7d09989bdf7755c2751b18d2260707db4a51e9e04
lane.queueMode lane self after-run - - local - - 3af915363b23553ae96974c4f1a959542bbd62519fea03ac477a4bed932fceaf
lane.reload lane/never self/other-lane reload laneReload - local - - 9eb3030695c5a31deb3f75fce35fac70add152588f6b45a181047dd25a3dc3c2
notify lane self now - - local - - 3af0e74ed7b972a0784ddbf3ef32ed963f2ef621be162f5c9483e37d71679c64
mcp.lane lane/never/read self/other-lane now laneContext - local - - 645a2c1fbdfcef399dac5ff8fdc445047851c2279fca85c8c1aef3b10e841dfa
account.move configure self reload - - local - - 439252a416678fb7efbad406ecb6831f5d3803752351cb651c4f0b8117032ca9
lane.list read machine now pagedLanes - - - paged 8f1dcc8e69a63a4e4ab92467032ba286075afa33e29f4eeb7f20e850c1ca1a2b
lane.search read machine now - - - - paged 66c042c62c88fbafc174d4afbeca0299ef9c9dceebf9d4770ee19529ab6f6259
lane.read read other-lane now - - - - paged 13e54c333384d5ec7308fc1aaa51bd16d5f077c893c8c05f543f6e87fb1dfa6a
lane.tree read other-lane now laneEditing - - - paged 9eb3030695c5a31deb3f75fce35fac70add152588f6b45a181047dd25a3dc3c2
lane.create create machine now - - - - - bfeebe97d24db1059630490a2bc595cfd360087f6bf81fa4752b16aed99ba8b6
lane.fork create other-lane now laneEditing - - - - 7c2f44408cd428f1a60055543e7bef243534c9e626843bc8f0a29eb322e04973
lane.clone create other-lane now laneEditing - - - - 7c2f44408cd428f1a60055543e7bef243534c9e626843bc8f0a29eb322e04973
lane.resume create other-lane now - - - - - 2aa141ab0bf0157a77c20c3c3f09b705ce803466c70bb95fda0dd9f892e8f782
lane.stop lane/destructive self/other-lane after-run - - - - - 2aa141ab0bf0157a77c20c3c3f09b705ce803466c70bb95fda0dd9f892e8f782
lane.archive lane/destructive self/other-lane after-run - - - - - 2aa141ab0bf0157a77c20c3c3f09b705ce803466c70bb95fda0dd9f892e8f782
lane.delete destructive self/other-lane now - - - - - e7db0395bc41837dd026ebe6a91a8ca57d87e1b7301b9958a7d6506e9024d559
lane.label lane self/other-lane now laneEditing - - - - 81db629d93dd97068d7b62c4afcc6aa336ef9dd16c7365eecad576c39bd1f4b7
lane.jump lane/destructive self/other-lane now laneEditing - - - - 6fc13dca070738ce0e588e1d3eda406bf4eac25ea668f5f1d68923118f854acd
lane.rewind lane/destructive self/other-lane now laneEditing - - - - 6fc13dca070738ce0e588e1d3eda406bf4eac25ea668f5f1d68923118f854acd
lane.move create other-lane now - - - - - fafc1100ab27e88129d8abe18f18f906ea24199fef914f8471d25a40f74523de
lane.export read other-lane now - - - - paged 9eb3030695c5a31deb3f75fce35fac70add152588f6b45a181047dd25a3dc3c2
lane.message destructive/lane other-lane now - - - - - 605258e121f7f918e6149c029ca16e3aa9f828ffe4a7b0d571e76dad676743b7
lane.wait read other-lane now - - - - - 50a6a255ba4ce8d703e99957029e89272a5044dbcffb1f0c07939ee854ce3fdc
lane.markRead lane other-lane now - - - - - 2aa141ab0bf0157a77c20c3c3f09b705ce803466c70bb95fda0dd9f892e8f782
archive.list read machine now - - - - paged 744f747dc65e83bd8d93a8ff0feebf8eb4a50198c8ae70c20e626dfc7ce3f671
archive.restore create machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
archive.purge destructive machine now - - - job - e8072824784297e0c0745945058537b01eac24b946b16b36ce2b7e59c9ca7c65
artifact.list read machine/other-lane now - - - - paged 2ebdaaff4cb36e5c8f2305462497c0ed7297b417968e960550a8f457aa222a95
artifact.read read machine/other-lane now - - - - paged fc11259bef08d96301f6712ec069cf4639f92f156c82b907e529673c66da01b7
artifact.remove destructive machine/other-lane now - - - - - fcabaa179a7bc4bad6441da3da78b18e9fa650a43fca2588f2e0a93599f5c4d2
files.list read self/other-lane now - - - - paged 1a6101a86e27863b0fff1aa8bb3e503f61952ef76d133f5fc95c2a518d3012e9
files.read read self/other-lane now - - - - paged 1a6101a86e27863b0fff1aa8bb3e503f61952ef76d133f5fc95c2a518d3012e9
files.search read self/other-lane now - - - - paged c9752caddc7d910a03e42fd87e5b8e408a4ffaf31a5fe2bce1b2f8be02260b85
files.write lane self/other-lane now - - - - - 6257b196da969c14412cc0f9866ff342ed8dc8c3108986049aae1bb78f682e71
files.create lane self/other-lane now - - - - - 95e070ee83a90347aad7a8c06d703048f96bf050ec533b59fc20b378d6a56a48
files.mkdir lane self/other-lane now - - - - - 1a6101a86e27863b0fff1aa8bb3e503f61952ef76d133f5fc95c2a518d3012e9
files.trash lane self/other-lane now - - - - - 1a6101a86e27863b0fff1aa8bb3e503f61952ef76d133f5fc95c2a518d3012e9
files.rename lane self/other-lane now - - - - - dec71f761999a917440ba4e6232cae7666cac287df048cbf479ccda4429bd5d8
files.transfer lane self/other-lane now - - - - - 5b7402a461b0bd015f64cabcf1092e1428a56ddfeddf3c649767c34d00f1ee68
git.info read self/other-lane now - - - - - a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
git.status read self/other-lane now - - - - - a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
git.diff read self/other-lane now - - - - paged ba2b300b212cfd0ca820a4f4930bccaeb83f0f53f551e187fb2e2f02c620931e
git.show read self/other-lane now - - - - - a7aee6996d970d766af1c5eed306a8dc9246d4d07f82b3923087353db0c181ca
git.branches read self/other-lane now - - - - paged a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
git.worktrees read self/other-lane now - - - - paged a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
git.fetch lane self/other-lane now - - - - - 0f739ffb0d2755ea2e180c0d3b2929950c9645bd2ebbc5a0c5fed0ab1708b2ba
git.pull lane self/other-lane now - - - - - a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
git.updateFromMain destructive self/other-lane now - - - - - 0161d3bef50f9f71ac17458816659e1c8818e5024e1529968ddf2300c4deb1ac
git.commitAll lane self/other-lane now - - - - - affed99229dd71abc133fed064a405f3d1ff40b28b98c20397b850a391a5cca2
git.checkout destructive self/other-lane now - - - - - 8bde580da7fd0a6890df3bc4f506a3d0359badf6b9104ae1e6eda0fb1f369265
git.renameBranch lane self/other-lane now - - - - - 05f5f254929f600762d29c5dccfa8113dcd21f733bba38b1b60db0e9790a5f9c
git.restoreFile destructive self/other-lane now - - - - - a7aee6996d970d766af1c5eed306a8dc9246d4d07f82b3923087353db0c181ca
git.merge destructive self/other-lane now - - - - - 8bde580da7fd0a6890df3bc4f506a3d0359badf6b9104ae1e6eda0fb1f369265
worktree.add create machine now - - - - - 74b3ae00bcad0908815ab12fd77d1a1a36af3d644379a337f485a5088d7934a8
worktree.restore create machine now - - - - - 74b3ae00bcad0908815ab12fd77d1a1a36af3d644379a337f485a5088d7934a8
worktree.recreate create machine now - - - - - 74b3ae00bcad0908815ab12fd77d1a1a36af3d644379a337f485a5088d7934a8
worktree.remove destructive machine now - - - - - 7884bf33fac783d9c58649487c69436f34268986237ccc29299a05aaa9259945
worktree.prune destructive machine now - - - - - 27df0035ed29980f4a14e99c65409125f30d9c5a73acf34a68458e96ee97bbb9
pr.list read self/other-lane now - - - - - a7ec2e50bb611fd9be363bad7565b3fb4d86edeca18caed29fc32a2d518147ad
pr.status read self/other-lane now - - - - - eaf22cfcd273ab7557d5c7e57cccb032b05477cf414980acea65440a03696e9a
pr.detail read self/other-lane now - - - - - 6627c92dc7e5ca88f27341b8aa1f5aa70351b1e98e5c431f5fa55b89cea0da55
folder.list read machine now pagedLanes - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
folder.browse read machine now - - - - paged f378100f83c0b99615cb20119f5547cd1058c5bf3e3ba3ef09e0fed1e4e950ef
folder.add create machine now - - - - - 27df0035ed29980f4a14e99c65409125f30d9c5a73acf34a68458e96ee97bbb9
folder.create create machine now - - - - - 27df0035ed29980f4a14e99c65409125f30d9c5a73acf34a68458e96ee97bbb9
folder.order create machine now - - - - - 8d1ef8acd4670b7556748173a0f322af414e0abca13f1736a0026fc2b58a9be5
folder.remove destructive machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
sandbox.list read machine now sandboxes - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
sandbox.create create machine now sandboxes - - - - 44d002cc5c2e53919d36f5ee14b7dd5db5770a5f38af14ea41679838e72cbc1d
sandbox.rename persistence machine now sandboxes - - job - 87a3d75aa8d4d1e2efa3a40d2c83cb63541787f2091875189b98ab6341e15ae3
sandbox.delete destructive machine now sandboxes - - job - 27df0035ed29980f4a14e99c65409125f30d9c5a73acf34a68458e96ee97bbb9
routine.list read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
routine.history read machine now - - - - paged d19df2d732418f38819625e007c41b1b815b962d55bd365fd04af5c4b63a4a5e
routine.activity read machine now - - - - paged a0ceb2c4eaf4256e92d429b203db5ebe340a6c581d41d5806244b53da8eb26af
routine.check read machine now - - - - - 9eabc16ad534d12588a51aa6a56376459b79bc86ccf6d581bc72b6797047877c
routine.create persistence machine now - - - - - 9eabc16ad534d12588a51aa6a56376459b79bc86ccf6d581bc72b6797047877c
routine.fromLane persistence machine now - - - - - ee1a6bbf6c49044232048269a0db760d549e06168f64d1bb8f7fdaf4bd10c292
routine.edit persistence machine now - - - - - 0c0985f809dcaba45411d4830a385d5f7423374c6d35203f7fe7c37de1950836
routine.enable persistence machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
routine.disable persistence machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
routine.run create machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
routine.cancel create machine now - - - - - ee1a6bbf6c49044232048269a0db760d549e06168f64d1bb8f7fdaf4bd10c292
routine.skipNext persistence machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
routine.pauseAll persistence machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
routine.archive persistence machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
routine.delete destructive machine now - - - - - 0a84dfa50cf2c48d9ce01fd3f2f7748a5eb0105a528af804826b3c62d5048050
skill.list read machine now - - - - paged c57e5987bdbbc8d6bf059cc32f8702b76da3f75ff2e38e6a4d7e9bfebb8d2f48
skill.read read machine now - - - - - d6e3d4e2ea7895d0975913aa85b3ea0e983abb75ff9582b307329093806b4fbd
skill.create persistence machine reload configFiles - - - - a01f8d27a823b3e1384d8cb8a661fc9d051584c6e5e42785f5213b139c4e67fb
skill.edit persistence machine reload configFiles - - - - e4238a93b1545f6802f08e1d81b5c02e1f75d30deff4970d71722c7b8ba23712
skill.install persistence machine reload - - - - - 9acb008671e67fe4c5b44fe4f0eef9bbaddf0b25131ab3328716138e27334f93
skill.share persistence machine reload - - - - - 9054935b2fc58b9673fe54c2056ee8fdaaf874bbb8809a95b7dbd50f33dc29d1
skill.delete destructive machine now configFiles - - - - f16f2498673e932012df57539890a0ec21f855c5f74bf0135bc86e43dc7aed3c
mcp.list read machine now - - - - paged c57e5987bdbbc8d6bf059cc32f8702b76da3f75ff2e38e6a4d7e9bfebb8d2f48
mcp.check read machine now - - - - - d59da275452fdfe196154d19c54a42076e994c4d4a59ab6a89ed2083408e7fac
mcp.add persistence/destructive machine reload - - - - - efe9ad47ce87434a4f7268262380f9c690610aaf6b01f7aea3ba8306dbd92d30
mcp.update persistence/destructive machine reload - - - - - efe9ad47ce87434a4f7268262380f9c690610aaf6b01f7aea3ba8306dbd92d30
mcp.enable persistence machine reload - - - - - af625573641fa2ccdce40c019f4abd038812a87bd0a2291afe1c4118b10186ff
mcp.disable persistence machine reload - - - - - af625573641fa2ccdce40c019f4abd038812a87bd0a2291afe1c4118b10186ff
mcp.expose persistence machine reload - - - - - 6855d26eb91f643e89f5ad09e497bcb9719dfa0b10f6b21e176e6a0ec1b50376
mcp.remove destructive machine now - - - - - af625573641fa2ccdce40c019f4abd038812a87bd0a2291afe1c4118b10186ff
package.list read machine now - - - - paged c57e5987bdbbc8d6bf059cc32f8702b76da3f75ff2e38e6a4d7e9bfebb8d2f48
package.checkUpdates read machine now - - - - paged c57e5987bdbbc8d6bf059cc32f8702b76da3f75ff2e38e6a4d7e9bfebb8d2f48
package.install persistence machine reload - - - job - 23db941b508ceb0cc228bc3da365b154017b919aeb81a71f93f95f7b03205939
package.update persistence machine reload - - - job - cca66be15460fc257f4c9b693fdbc5970c3d90cd73d8629844bb42419d504007
package.remove persistence machine reload - - - job - 23db941b508ceb0cc228bc3da365b154017b919aeb81a71f93f95f7b03205939
claude.installProvider persistence machine reload - - - job - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.installCli persistence machine reload - - - job - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
settings.read read machine now - - - - - b583a3ed7b8127be3f8295c5b0c5ee0001bfefa7f705cb826e6ab7f6a3eeae8d
settings.set configure machine new-lanes - - - - - 485f4a960173a17dc2cefacaab8c8407bb7d144771b0caa06fd3519a079f1683
directives.read read machine now - - - - - c4ce3c8d688a6d449c2f3e03ee630e148621c78ea5cfcf70fbf303b298f34816
directives.set configure machine next-request folderDirectives - - - - 151c12ef19a8018b29008c40db21c09d94e8ed4a9036aca93160f96ea69837c1
instructions.read read machine now - - - - - c226287455067d173a9742fe4d3f4cc53ff0e7512ed7df9276c655a3630912b6
instructions.edit persistence machine next-request - - - - - b71c4121501aef1177284d95ca2742b3f1d30f8bba3692c2d34ab793a76dce48
config.read read/never machine now configFiles - - - - 998b4a286805425b70e925d4ee9f505399c3d0e39fd42052a634e0972da84fe7
config.write persistence/never machine reload configFiles - - - - e8983f45684ec98434e0e3b002353a7589daec3ec975abe448e8536522bfed39
claude.accounts read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.routing configure machine new-lanes - - - - - edd52ffb3c32267944a7157a2956b245adb2b61df01b1653eaee0e234ec01139
claude.reorder configure machine new-lanes - - - - - d41d6ee7ba1c9a3889a121b976831960390a0bd8efffa6b1cb3fdda62636b7ab
machine.status read machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.doctor read machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.refreshEnvironment configure machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.reach destructive machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.exec create machine now - - - - - c7df6ed9e9ad696d882fad42705f69b14f13b45965819259d60ead4a596a5398
machine.models read machine now - - - - paged 1f53a76be30b0eae49b13e4768c1a87783b7ce6499fd14ed3fdb6a6587355a97
machine.providers read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.commands read machine now - - - - paged c57e5987bdbbc8d6bf059cc32f8702b76da3f75ff2e38e6a4d7e9bfebb8d2f48
machine.usage read machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.telemetry read machine now - - - - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
service.update destructive machine now - - - job - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
service.pause never machine now - surface local - - 58b0ac567e7d7cddafe40ed512d78d6d4c95ac9b95f76170f97764185435a4b7
maintenance.scan read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
maintenance.run destructive machine now - - - - - 92da1e638c429fe96d86b3c74ff44820f089e6fdeeb7523e958a800334ad1a60
hosts.list read machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.search read self now - - local - - bb88ccb4ab6f43e369959e481ff8de8bf4b6d42e14bba0cc7a696671147b17b2
brain.flag lane self now - - local - - 5b85d6a81378bcd3832d874a33ff22ecc970492f17ede6109ec083a89881b556
brain.status read machine now - - - - paged 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.find read machine now - - - - - 07a2a5546a3c9fbad64c315db0789c97cf7d0498721cc19f0cf3c1cc8c9c30e4
brain.queue lane machine now - - - - - 96b2ad3044f9bf47d16805c4036fb226092e66fa88a8bb0c53cbaaa164c40d00
ui.open lane self now - - local - - d6a5be87c0479f944540c3f2cf4657e204e0bd6ac775270c90f11257ae6cc29a
account.signIn never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
account.signOut never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
provider.login never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
provider.logout never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.login never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.logout never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.addAccount never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
claude.removeAccount never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
mcp.login never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
mcp.logout never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
machine.enroll never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
control.machines never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
control.lookupEnrollment never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
control.approveEnrollment never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
control.renameMachine never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
control.removeMachine never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
grant.issue never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
hosts.settingsAccess never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
agentControl.set never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
routine.trust never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
routine.allowOps never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
folder.trust never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
webAccess.key never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.review never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.tidy never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.merge never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.forget never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
brain.reset never machine now - - local - - 32062bdb9024160d3b9816f12ba2f337808ee107449f8bf08d55b0026944f51e
`
  .trim()
  .split('\n')

function variants<T extends string>(field: T | ((a: OpArgs, c: OpContext) => T)) {
  if (typeof field !== 'function') return field
  return [
    ...new Set([
      field({ file: 'settings' }, { self: true }),
      field({ file: 'settings', lane: 'other', ref: 'other' }, { self: false }),
      field({ file: 'models' }, { self: false }),
      field({ file: 'settings', ref: 'other' }, { self: false, createdByAsking: true }),
      field({ action: 'inspect', config: { command: 'fixture' } }, { self: true }),
    ]),
  ].join('/')
}
it('freezes the catalog declarations and argument schemas', () => {
  const rows = OP_CATALOG.map((op) =>
    [
      op.name,
      variants(op.tier),
      variants(op.scope),
      op.applies,
      op.flag ?? '-',
      op.surfaceOnly ? 'surface' : '-',
      op.routable === false ? 'local' : '-',
      op.job ? 'job' : '-',
      op.paged ? 'paged' : '-',
      createHash('sha256').update(JSON.stringify(op.args)).digest('hex'),
    ].join(' '),
  )
  expect(rows).toEqual(baseline)
})
it('names each op once; help, positionals and redactions describe the actual arguments', () => {
  expect(new Set(OP_CATALOG.map((op) => op.name)).size).toBe(OP_CATALOG.length)
  for (const op of OP_CATALOG) {
    expect(isOpName(op.name), op.name).toBe(true)
    expect(op.summary, op.name).toMatch(/^[^\n]+$/)
    expect(op.args, op.name).toMatchObject({ additionalProperties: false })
    for (const key of [...(op.positional ?? []), ...(op.sensitive ?? [])])
      expect(Object.hasOwn(op.args.properties, key), `${op.name}.${key}`).toBe(true)
  }
})

it('freezes the workspace lane selector separately from revisions and PR URLs', () => {
  expect(OP_CATALOG.filter((op) => op.laneArg === 'target').map((op) => op.name)).toEqual(
    `files.list files.read files.search files.write files.create files.mkdir files.trash files.rename files.transfer
     git.info git.status git.diff git.show git.branches git.worktrees git.fetch git.pull git.updateFromMain git.commitAll git.checkout git.renameBranch git.restoreFile git.merge
     pr.list pr.status pr.detail machine.exec`.split(/\s+/),
  )
})

it('freezes machine.exec: argv only after --, verbatim, and output framed as data', () => {
  const exec = OP_CATALOG.find((op) => op.name === 'machine.exec')
  expect(exec).toMatchObject({ rest: 'argv', untrustedResult: true, laneArg: 'target' })
  expect(OP_CATALOG.filter((op) => op.rest !== undefined).map((op) => op.name)).toEqual([
    'machine.exec',
  ])
})

it('freezes lane tool deadline overrides', () => {
  expect(
    Object.fromEntries(
      OP_CATALOG.filter((op) => op.deadlineMs !== undefined).map((op) => [op.name, op.deadlineMs]),
    ),
  ).toEqual({
    'lane.wait': 1_860_000,
    'git.checkout': 45_000,
    'git.commitAll': 45_000,
    'git.fetch': 45_000,
    'git.merge': 45_000,
    'git.pull': 45_000,
    'git.renameBranch': 45_000,
    'git.restoreFile': 45_000,
    'git.updateFromMain': 45_000,
    'worktree.add': 100_000,
    'worktree.prune': 100_000,
    'worktree.recreate': 100_000,
    'worktree.remove': 100_000,
    'worktree.restore': 100_000,
    'maintenance.scan': 15_000,
    'maintenance.run': 15_000,
    'routine.check': 15_000,
    'files.search': 20_000,
    'machine.exec': 60_000,
    'service.update': 600_000,
    'package.list': 600_000,
    'package.checkUpdates': 600_000,
    'package.install': 600_000,
    'package.update': 600_000,
    'package.remove': 600_000,
  })
})
