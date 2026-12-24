# 基础镜像，可以先执行 docker pull openjdk:17-jdk-slim
FROM eclipse-temurin:17-jdk

# 作者
MAINTAINER flocier

# 配置
ENV PARAMS=""

# 时区
ENV TZ=PRC
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

# 中文 GenUI PDF 导出需要可嵌入的 CJK 字体；由 apt 包 fonts-noto-cjk 提供。
ENV GENUI_PDF_FONT=/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

# 添加应用
ADD target/WhatUWish-app.jar /WhatUWish-app.jar

ENTRYPOINT ["sh","-c","java -jar $JAVA_OPTS /WhatUWish-app.jar $PARAMS"]