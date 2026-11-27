/**
 * 跨层共享类型、常量与错误契约。
 *
 * <p>准入标准：被两个及以上模块使用，且不依赖 domain/case/infrastructure 的任何类型。
 * 领域模型、聚合、值对象和承载业务语义的枚举仍留在 domain；本模块只放 HTTP 边界或
 * 基础设施契约需要的纯错误、纯枚举、配置绑定对象与常量。</p>
 */
package com.flocier.types;
