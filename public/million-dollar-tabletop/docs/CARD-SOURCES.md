# 卡片资料与原创补全

公开资料核实记录始于2027-01-01；以下保留来源和可确认字段，另记录用户授权的设计补全。当前普通局使用“参考资料＋原创补全牌库”，教学复现使用独立固定练习牌堆。中文名称为本项目译名；所有新卡面为原创矢量绘制，未裁切用户照片。

## 一手来源

- Grail Games 游戏页：https://www.grailgames.games/our-games/millions-of-dollars
- 官方第二版规则（两页）：https://www.grailgames.games/s/RulesRole-S_MoD_EN.pdf
- 官方商店：https://www.grailgames.games/store/p/millions-of-dollars
- 官方组件照片 Setup：https://images.squarespace-cdn.com/content/v1/62e17bf47de1842f5a971df9/c0f01e5a-1479-41e3-a9c6-a297ae5592b2/Setup-MillionsOfDollars.png
- 官方近照 (1)：https://images.squarespace-cdn.com/content/v1/62e17bf47de1842f5a971df9/f21a3ecf-263f-4c70-b157-5e45aaf97ba9/MillionsOfDollars+%281%29.jpg
- 官方近照 (2)：https://images.squarespace-cdn.com/content/v1/62e17bf47de1842f5a971df9/939f3965-55ff-4714-81a2-911676eaaf8f/MillionsOfDollars+%282%29.jpg
- 官方角色照片 (4)、(5) 亦已检查，展示相同六角色，没有额外赃物表。
- 原有用户教学资料见项目 README；原记录“美国超市局”保留1500万和怪盗、暴徒各300万数值，根据用户参考图5可见 United States Mint 校正为“美国铸币局”。不将教学记录冒称为第二版官方数据。
- 用户提供的五张参考照片补充角色造型、牌背与赃物信息。参考图2“黑色魅影”可辨1300万、司机500万；相应英文名 Black Phantom 是本项目配套译名。

第二版标注为2024年版本、3–9人。角色对应为 The Tech／技术员、The Acrobat／当前怪盗、The Brute／暴徒、The Mentalist／当前欺诈师、The Brain／智囊、The Driver／司机。沿用当前中文界面称呼。商店明确第二版调整了规则与人数，不能根据旧版卡表推断新版构成。

## 可确认数据

金额以百万美金为内部单位。

| 卡片 | 金额 | 加成 | 来源与完整性 |
| --- | --- | --- | --- |
| 美国铸币局／United States Mint | 15 | 怪盗+3、暴徒+3 | 金额与奖励来自用户教学资料；名称依据用户参考图5校正 |
| Stradivarius／斯特拉迪瓦里小提琴 | 10 | 司机+3、欺诈师+3 | 第二版 Setup 与近照 (1)，金额及加成完整可读 |
| U.S. Bullion Depository／美国金库 | 17 | 欺诈师+5 | 第二版近照 (2)，金额及加成完整可读 |
| Russian Clock Egg／俄罗斯钟表彩蛋 | 13 | 原卡未确认 | 第二版近照 (2)，奖励被遮挡；当前设计补为技术员+3、智囊+3，明确标注原创 |
| 黑色魅影 | 13 | 司机+5 | 用户参考图2补充可辨中文与完整奖励；英文为项目译名 |
| 现金纸钞 | 1、5 | 不适用 | 官方 Setup 与近照 (2)，张数未核实 |
| 参与／退出牌、首领牌 | 不适用 | 不适用 | 第二版规则与 Setup |

## 缺口与使用边界

此前公开资料检索未取得与教学版本一致的完整赃物牌表；官方两页规则及商店页没有逐张列出赃物、现金张数及每类实体数量。当前交付不能声称已补齐原版所有卡片，未知的原版奖励仍保持“未核实”。

用户随后明确授权：“先按照网上能找到卡片上的数值的补全，没有的自行根据规则发挥”。据此，设计稿确定28张目标规模，保留上表可确认数值；俄罗斯钟表彩蛋仅补奖励，L06–L28的名称、金额、奖励全部原创。原创牌沿用“幸存角色追加公共池”的现有机制，不添加特殊技能。

当前图鉴共46个独立牌面：6角色、28赃物、4钞票面、6辅助面、2共用牌背。普通新对局按启用角色过滤、无放回抽五张；教学仍用1500万同牌×5，用户导入与旧存档保持各自牌堆。图鉴可查看名称、金额、奖励三个字段的来源；牌面底部标记“资料确认”“参考照片”“部分原创”或“原创设计”。

完整细节见 [CARD-DESIGN.md](CARD-DESIGN.md)，结构化设计快照为 [card-design-loot-v1.json](card-design-loot-v1.json)，实际共用数据为 `src/loot-data.js`。如取得新资料，可逐字段更新来源和数值；原创部分的平衡性仍需多人实局验证。
