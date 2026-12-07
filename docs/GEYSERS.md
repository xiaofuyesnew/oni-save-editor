# 间歇泉与火山

## 支持范围

支持新增、编辑 `GeyserGeneric_<type>` 对象。新增既可使用默认参数，也可沿用已有对象的参数；支持存档中尚不存在的类型。内置 27 种配置来自本机游戏构建 `740622` 的 `GeyserGenericConfig.GenerateConfigs`，通过只读程序集元数据和 IL 核对；中文名称读取本机官方翻译，缺少游戏时使用内置名称。

铝、钨、铌、钴火山与液硫泉依赖眼冒金星，浑浊盐水泉依赖对应 DLC。类型列表按存档头部的 DLC 和已有对象筛选。新增数量最多 100 个；不删除已有泉，不直接转换已有类型，不改写地形、建筑或模拟网格。

## 参数与游戏载入

| 组件／字段 | 用途 |
| --- | --- |
| `KPrefabID.InstanceID` | 全局唯一实例编号 |
| 对象 `position` | 泉／火山所在星球和底部定位格 |
| `Geyser.configuration.typeId` | 类型的 SDBM 小写字符串哈希 |
| `rateRoll`／`scaledRate` | 活跃期平均 kg/周期 |
| `iterationLengthRoll`／`scaledIterationLength` | 喷发循环总长度，秒 |
| `iterationPercentRoll`／`scaledIterationPercent` | 每次喷发占循环的比例 |
| `yearLengthRoll`／`scaledYearLength` | 活跃＋休眠总长度，秒 |
| `yearPercentRoll`／`scaledYearPercent` | 活跃期占总长度的比例 |
| `Studyable` | 分析完成、待分析与剩余研究工作 |
| `Uncoverable.hasBeenUncovered` | 揭露状态；不清除覆盖地形 |
| `UserNameable.savedName` | 用户设置名称 |

游戏的 `GeyserInstanceConfiguration.Init` 在载入后从五个 Roll 重新计算缓存，因此只修改 `scaled*` 会失效。实现反解游戏的 logistic `Resample`，同步写入 Roll 和缓存，并按游戏的 float32 运算对齐。参数限制为该类型的官方范围，固定参数（例如渗油裂缝的循环长度）保留固定值。

每周期 600 秒。喷发瞬时速率为 `scaledRate / (600 × scaledIterationPercent)`；计入休眠后的平均 kg/周期为 `scaledRate × scaledYearPercent`。喷出温度来自类型配置，界面只读；`PrimaryElement._Temperature` 是对象本体温度，不能作为喷出温度修改。

## 位置与新对象

读取存档中的 `WorldContainer`，提供星球名称、尺寸和全局偏移；没有该组件时使用整个主世界。火箭内部不作为放置星球。

界面坐标相对于星球左下角，写入全局位置 `x = offsetX + localX + 0.5`、`y = offsetY + localY + 0.01`。按官方 `EntityTemplates.GenerateOffsets` 计算占用范围：横向从 `floor(width/2)-width+1` 至 `floor(width/2)`，纵向从 0 至 `height-1`。检查整个区域是否越界，以及与其他泉／火山是否重叠。地形／建筑由游戏中确认，不以对象坐标检查替代模拟网格检查。

新增直接使用当前存档的组件模板构造新对象，不复制其他对象的引用、模组数据和状态。旧版不存在的空 `InfraredPrimaryElement` 组件省略；必要模板缺失或结构不同会拒绝导出。

`StateMachineController` 额外数据采用同存档的序列化版本，写入版本号、4 字节有效载荷长度、0 条状态机记录。游戏随后初始化新的状态机。新编号取 `max(nextUniqueID, 所有对象及嵌套对象 InstanceID 最大值 + 1)`，并更新计数器。

## 导出与验证

保留原存档头、模板、模拟网格和全局游戏数据。已编辑组件写回前要求原始序列化逐字节一致；移动对象要求整个原对象序列化一致。新增追加对象字节，必要时增加新分组，修正对象数、分组长度与总分组数。导出后重新解析，要求完整存档对象与预期一致。

本机 7.37、7.38 的测试覆盖已有／新类型新增、参数编辑、跨位置移动、唯一编号、空状态机、非编辑对象逐字节保留、原文件哈希不变、非法输入不污染会话和 HTTP 导出。浏览器测试覆盖新增／复制／撤销、范围与重叠提示、未导出修改保护、预览、实际下载及手机布局。

间歇泉与火山功能已由用户在游戏内验证。其他构建或模组对类型参数和组件结构的扩展需要单独核对。
