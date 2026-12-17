# 分册 03-03：Spring Web 参数解析（URL / Header / Body）

> 来源：傅健《Spring 编程常见错误 50 例》第 09–11 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、URL 解析

### 1.1 `@PathVariable` 的值中含 `/`

**症状**：`@GetMapping("/hi1/{name}")` 收到 `GET /hi1/xiao/ming` 时接口不被进入、直接 404；`GET /hi1/xiaoming/` 不报错但 `name` 变成 `xiaoming`（结尾 `/` 被静默吞掉）。可机械识别的特征：路径变量的取值来源可能是路径、URL、文件名等含 `/` 的字符串，而映射仍是单个 `{}` 占位符。两种表现同源：Spring 先按路径精确匹配，失败后再按 Pattern 模糊匹配，任何一步都匹配不上就报 404，因此"参数为 null"和"接口找不到"在这里是同一件事。

**错误写法**：

```java
@RequestMapping(path = "/hi1/{name}", method = RequestMethod.GET)
public String hello1(@PathVariable("name") String name) {
    return name;
}
```

**正确写法**：

```java
private AntPathMatcher antPathMatcher = new AntPathMatcher();

@RequestMapping(path = "/hi1/**", method = RequestMethod.GET)
public String hi1(HttpServletRequest request) {
    String path = (String) request.getAttribute(HandlerMapping.PATH_WITHIN_HANDLER_MAPPING_ATTRIBUTE);
    String matchPattern = (String) request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
    return antPathMatcher.extractPathWithinPattern(matchPattern, path);
}
```

**规则**：
- MUST NOT 把可能含 `/` 的业务值（路径、URL、文件名、用户输入）交给单个 `{}` 占位符，一个占位符只匹配一个路径段。
- MUST 在确需承载 `/` 时用 `@RequestMapping(path = "/hi1/**")` 配合 `HandlerMapping.PATH_WITHIN_HANDLER_MAPPING_ATTRIBUTE`、`HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE` 与 `AntPathMatcher#extractPathWithinPattern(matchPattern, path)` 提取。
- MUST NOT 用 `request.getRequestURI().split("/hi1/")[1]` 之类字符串切割替代，值中含 `/hi1/` 时结果错误。
- SHOULD 对参数做 URL 编码，或把该值降级为 `@RequestParam`/Header 传递。
- MUST 知悉结尾 `/` 被接受源于 `useTrailingSlashMatch`（默认启用），不得依赖它做参数解析。

**原文依据**：第 09 讲·案例 1，`AbstractHandlerMethodMapping#lookupHandlerMethod` 先查 `MappingRegistry#urlLookup` 精确匹配、失败后由 `RequestMappingInfo#getMatchingCondition` 走 `PatternsRequestCondition`，最终 `AntPathMatcher#match` 匹配不上 `"/hi1/xiao/ming"` 与 `"/hi1/{name}"` 而报错；结尾 `/` 能匹配是 `getMatchingPattern` 在 `useTrailingSlashMatch` 下用 `pattern + "/"` 重试成功，故解析结果少了 `/`。

**例外/边界**：原文未涉及 `PathPatternParser`（`spring.mvc.pathmatch.matching-strategy`）下的差异，也未涉及 `useSuffixPatternMatch`（后缀匹配）与 `useTrailingSlashMatch` 的区别，以及 `useTrailingSlashMatch` 在新版本中的默认值变化。

### 1.2 `@RequestParam` / `@PathVariable` 未显式指定名称

**症状**：IDE 中正常，换项目或上线后同一接口 500，异常为 `Name for argument type [java.lang.String] not available, and parameter name information not found in class file either.`。特征：注解上只有类型没有名字。注意失败点在参数名解析，而不是请求里没有这个参数——只要请求正常传参，业务代码就"看起来应该能跑"，所以最容易在环境迁移时才暴露。

**错误写法**：

```java
@RequestMapping(path = "/hi2", method = RequestMethod.GET)
public String hi2(@RequestParam String name) { return name; }
```

**正确写法**：

```java
@RequestMapping(path = "/hi2", method = RequestMethod.GET)
public String hi2(@RequestParam("name") String name) { return name; }
```

**规则**：
- MUST 在 `@RequestParam`、`@PathVariable` 中显式写出参数名。
- MUST NOT 依赖反射取参数名：它要求 class 文件保留 `MethodParameters`（`-parameters`）或 `LocalVariableTable`（`debug`）。
- MUST 知悉 `maven-compiler-plugin` 的 `<debug>false</debug>`、`<parameters>false</parameters>` 会同时抹掉这两类信息，而 IDEA 默认开启，故"IDE 能跑"不等于产线能跑。
- MUST 区分 Spring 的 `@RequestParam`/`@PathVariable`（需额外导包）与 JAX-RS 的 `@QueryParam`/`@PathParam`（JAX-RS 自带），不得混用注解体系。

**原文依据**：第 09 讲·案例 2，`AbstractNamedValueMethodArgumentResolver#updateNamedValueInfo` 在 `info.name` 为空时回退 `parameter.getParameterName()`，取不到即抛 `IllegalArgumentException`；`javap -verbose` 可见参数名分别来自 `LocalVaribleTable` 与 `MethodParameters`。

**例外/边界**：原文未涉及 Kotlin 特化路径与 GraalVM 原生镜像下的参数名保留。

### 1.3 未考虑请求参数是否可选

**症状**：多参数接口在某个参数缺失时直接返回 400（`ServletRequestBindingException: Missing argument 'address' for method parameter of type String`），而不是把参数置为 `null`。可机械识别的特征：方法上有多个 `@RequestParam`，调用方只提供了其中一部分。要注意这与"参数为 null"是两回事：接口方法根本不会被调用，反射调用前就已在参数解析阶段失败。

**错误写法**：

```java
@RequestMapping(path = "/hi4", method = RequestMethod.GET)
public String hi4(@RequestParam("name") String name, @RequestParam("address") String address) {
    return name + ":" + address;   // 只传 name → 400
}
```

**正确写法**：

```java
// 四选一：默认值 / required=false / @Nullable / Optional
@RequestParam(value = "address", defaultValue = "no address") String address
@RequestParam(value = "address", required = false) String address
@RequestParam(value = "address") @Nullable String address
@RequestParam(value = "address") Optional<String> address
```

**规则**：
- MUST 为每个 `@RequestParam` 显式决定可选或必选；默认语义是必选（`required` 默认 `true`），缺失即 400，不得指望"缺失自动为 null"。
- MUST 对可选参数使用 `required = false` 或 `defaultValue` 之一。
- MUST 知悉可选判定为 `namedValueInfo.required && !nestedParameter.isOptional()`；`MethodParameter#isOptional()` 只认 `Optional` 类型、任意名为 `Nullable` 且 `RetentionPolicy.RUNTIME` 的注解（如 `org.springframework.lang.Nullable`、`edu.umd.cs.findbugs.annotations.Nullable`）与 Kotlin 可选类型。
- MUST NOT 用基本类型接收可选参数，`handleNullValue` 对基本类型直接报错，应改用包装类型。

**原文依据**：第 09 讲·案例 3，`@RequestParam` 由 `RequestParamMethodArgumentResolver` 解析，父类 `AbstractNamedValueMethodArgumentResolver#resolveArgument` 依次判断 `defaultValue` → `required && !isOptional()`（命中则 `handleMissingValue` 抛 `ServletRequestBindingException`）→ `handleNullValue`。

**例外/边界**：原文仅提到"接受类型是 boolean 返回 false、基本类型直接报错"，未展开其他默认值细节；未说明此处抛出的 `ServletRequestBindingException` 与 `MissingServletRequestParameterException` 的对应关系；也未涉及 `@CookieValue`、`@ModelAttribute` 的同类必选判定。

### 1.4 请求参数无法转化为目标类型（日期等自定义格式）

**症状**：用非 `String` 类型接收参数时返回 400，信息为 `Failed to convert value of type 'java.lang.String' to required type 'java.util.Date'`（底层 `ConversionFailedException`）。可机械识别的特征：参数类型不是 `String`，且请求值是一种"人看起来合法"、但目标类型并不支持的格式。注意这类失败发生在参数解析之后、方法调用之前，所以日志里能看到参数名却看不到方法内的任何输出。

**错误写法**：

```java
@RequestMapping(path = "/hi6", method = RequestMethod.GET)
public String hi6(@RequestParam("Date") Date date) { return "date is " + date; }  // ?date=2021-5-1 20:26:53 → 400
```

**正确写法**：

```java
// 方案一：用目标类型真正支持的格式，如 ?date=Sat, 12 Aug 1995 13:30:00 GMT
// 方案二（首选）：@DateTimeFormat 命中内置 AnnotationParserConverter
@RequestParam("date") @DateTimeFormat(pattern = "yyyy-MM-dd HH:mm:ss") Date date
```

**规则**：
- MUST 为每个非 `String` 参数确认存在可用转化器且请求值格式与目标类型真正支持的格式一致。
- MUST 在自定义格式的日期/时间参数上标注 `@DateTimeFormat(pattern = ...)`：`AnnotationParserConverter#matches` 的判定是 `targetType.hasAnnotation(this.annotationType)`，缺注解即不命中。
- MUST 知悉解析出的原始值始终是 `String` 或 `String[]`（`RequestParamMethodArgumentResolver#resolveName` 调 `request.getParameterValues(name)`），随后由 `WebDataBinder#convertIfNecessary` 按源/目标类型找转化器：`int` 走 `StringToNumberConverterFactory`，`Date` 落到 `ObjectToObjectConverter`（反射找构造器或 `valueOf`/`from` 工厂方法，最终调 `Date(String)`）。
- SHOULD 格式特殊时自定义 `Converter`/`Formatter` 并注册，而不是让调用方猜内置格式。

**原文依据**：第 09 讲·案例 4，`AbstractNamedValueMethodArgumentResolver#resolveArgument` 解析后调用 `binder.convertIfNecessary(...)`；`ObjectToObjectConverter#convert` 的 `ctor.newInstance(source)` 失败被包成 `ConversionFailedException`；`FormattingConversionService#addFormatterForFieldAnnotation` 注册的日期转化器要求目标类型带 `@DateTimeFormat`。

**例外/边界**：原文未涉及 `@DateTimeFormat` 的 `iso` 属性、`DateTimeFormatterRegistrar` 全局默认格式，也未涉及 `@InitBinder` 注册 `PropertyEditor` 的替代路径。

## 二、Header 解析

### 2.1 用 `Map` 接收 `@RequestHeader`，同名多值 Header 只剩一个值

**症状**：`@RequestHeader Map map` 遇到两行 `myheader: h1` 与 `myheader: h2` 时只返回 `{myheader=h1, ...}`，而非全部值。可机械识别的特征：`@RequestHeader` 参数的类型是裸 `Map` 或 `LinkedHashMap`，而调用方可能发送同名多值 Header；改用 `MultiValueMap` 或 `HttpHeaders` 后输出形如 `[myheader:"h1", "h2", ...]`。这个错误之所以隐蔽，是因为单值 Header 下它完全正常。

**错误写法**：

```java
@RequestMapping(path = "/hi1", method = RequestMethod.GET)
public String hi1(@RequestHeader() Map map) { return map.toString(); }
```

**正确写法**：

```java
@RequestMapping(path = "/hi1", method = RequestMethod.GET)
public String hi1(@RequestHeader() MultiValueMap map) { return map.toString(); }

// 推荐：HttpHeaders 本身是 MultiValueMap 子类型，且有 getContentType() 等便捷方法
@RequestMapping(path = "/hi1", method = RequestMethod.GET)
public String hi1(@RequestHeader() HttpHeaders map) { return map.toString(); }
```

**规则**：
- MUST NOT 用 `Map`（含 `LinkedHashMap`）承载全部 Header，其 value 泛型是单个 `String`，无法表达多值。
- MUST 改用 `MultiValueMap` 或 `HttpHeaders`，二者走 `RequestHeaderMapMethodArgumentResolver` 的 `MultiValueMap.class.isAssignableFrom(paramType)` 分支，用 `webRequest.getHeaderValues(headerName)` 逐值 `result.add(...)`。
- SHOULD 优先 `HttpHeaders`（专用于 Header 的 `MultiValueMap` 子类型）。
- MUST 知悉两种多值表达：`Key: value1,value2`（单行逗号分隔，普通 `Map` 也拿到整串）与 `Key: value1` + `Key: value2`（多行，普通 `Map` 丢值）。
- MUST 知悉根因：普通 Map 分支调 `webRequest.getHeader(headerName)`（Tomcat 下 `MimeHeaders#getValue`），`equalsIgnoreCase` 命中即 `return`。

**原文依据**：第 10 讲·案例 1，`RequestHeaderMapMethodArgumentResolver#resolveArgument` 的两个分支差异，以及 Tomcat `MimeHeaders#getValue` 只返回第一个匹配值。

**例外/边界**：原文未涉及非 Tomcat 容器下 `getHeader` 的具体实现差异。

### 2.2 从 `Map` 中按任意大小写取 Header 得到 `null`

**症状**：请求发送 `myheader: myheadervalue`，`@RequestHeader("MyHeader") String` 能取到值，而 `map.get("MyHeader")` 返回 `null`（输出 `myheadervalue compare with : null`）。可机械识别的特征：同一方法里既用注解直接绑定 Header，又用 `MultiValueMap`/`Map` 接收全部 Header，两者对同一个名字给出不同结果。结论只有一句：绑定路径忽略大小写，容器路径不忽略。

**错误写法**：

```java
public String hi2(@RequestHeader("MyHeader") String myHeader, @RequestHeader MultiValueMap map) {
    return myHeader + " compare with : " + map.get("MyHeader");   // null
}
```

**正确写法**：

```java
// 方案一：MultiValueMap 的 key 与请求实际大小写一致
... + map.get("myHeader");
// 方案二（推荐）：HttpHeaders 内部是 LinkedCaseInsensitiveMap，取 key 忽略大小写
public String hi2(@RequestHeader("MyHeader") String myHeader, @RequestHeader HttpHeaders map) {
    return myHeader + " compare with : " + map.get("MyHeader");
}
```

**规则**：
- MUST NOT 假设 Header 名大小写不敏感在所有获取路径上都成立：协议不敏感，不等于框架每个接口都不敏感。
- MUST 用 `MultiValueMap`（`LinkedMultiValueMap`）时按请求中实际出现的大小写取 key，或直接改用 `HttpHeaders`。
- SHOULD 统一以 `HttpHeaders` 作为 Header 容器：其构造器为 `new LinkedCaseInsensitiveMap<>(8, Locale.ENGLISH)`，`get()` 忽略大小写。
- MUST 知悉直接绑定忽略大小写的原因：`RequestHeaderMethodArgumentResolver#resolveName` → `request.getHeaderValues(name)` → Tomcat `ValuesEnumerator#findNext` 使用 `equalsIgnoreCase`；而 Map 的 key 来自 `webRequest.getHeaderNames()`（Tomcat `NamesEnumerator#findNext`）**原样返回名称、不做大小写归一**，存储容器又是 `LinkedHashMap`。

**原文依据**：第 10 讲·案例 2，`ValuesEnumerator#findNext` 与 `NamesEnumerator#findNext` 的行为差异，以及 `HttpHeaders` 构造器使用 `LinkedCaseInsensitiveMap`。

**例外/边界**：原文未涉及 HTTP/2 中 Header 名强制小写的规范化行为，也未涉及日志/序列化时 key 的大小写呈现。

### 2.3 在 Controller 中随意设置 `Content-Type` 等特殊响应 Header

**症状**：`addHeader(HttpHeaders.CONTENT_TYPE, "application/json")` 后实际返回 `Content-Type: text/plain;charset=UTF-8`，而同方法里自定义的 `myheader` 设置成功。特征：`addHeader`/`setHeader` 出现 `Content-Type`，方法返回 `String`。之所以"自定义头生效、Content-Type 不生效"，是因为后者是容器层面的特殊头，走了另一条设置路径；最终响应类型由返回值的协商结果决定，而不是由 Controller 里的设置决定。

**错误写法**：

```java
@RequestMapping(path = "/hi3", method = RequestMethod.GET)
public String hi3(HttpServletResponse httpServletResponse) {
    httpServletResponse.addHeader("myheader", "myheadervalue");
    httpServletResponse.addHeader(HttpHeaders.CONTENT_TYPE, "application/json"); // 不生效
    return "ok";
}
```

**正确写法**：

```java
// 方案一：用 produces 约束可返回的 MediaType
@RequestMapping(path = "/hi3", method = RequestMethod.GET, produces = {"application/json"})
// 方案二：由调用方带 Accept 头约束，GET /hi3 + Accept: application/json
// 方案三：让返回值本身与目标 MediaType 匹配（真正返回 JSON 类型）
```

**规则**：
- MUST NOT 依赖 `HttpServletResponse#addHeader`/`setHeader` 决定 `Content-Type`：Spring Boot 内嵌 Tomcat 下 `Response#addHeader` 对首字母 `C`/`c` 的头调用 `checkSpecialHeader`，`name.equalsIgnoreCase("Content-Type")` 时执行 `setContentType(value)` 并 `return true`，不写入 Headers 集合。
- MUST 用 `produces`（影响 `getProducibleMediaTypes`，读取 `HandlerMapping.PRODUCIBLE_MEDIA_TYPES_ATTRIBUTE`）或让调用方带 `Accept`（影响 `getAcceptableMediaTypes`）来约束响应 MediaType。
- MUST 知悉最终类型由 `AbstractMessageConverterMethodProcessor#writeWithMessageConverters` 协商：`outputMessage.getHeaders().getContentType()` 非空且 `isConcrete()` 时以其为准，否则取 `Accept` 与可产生类型的交集。
- MUST 知悉无约束时 `String` 返回值命中 `StringHttpMessageConverter`，默认 `text/plain;charset=UTF-8`（`AbstractHttpMessageConverter#addDefaultHeaders` 补 charset）。
- SHOULD NOT 靠猜测哪个 MessageConverter 生效来调响应格式：`WebMvcConfigurationSupport#addDefaultHttpMessageConverters` 注册的转换器有优先顺序（`TEXT_PLAIN` 优先于 JSON），`getProducibleMediaTypes()` 遍历顺序即该顺序。

**原文依据**：第 10 讲·案例 3，Tomcat `org.apache.catalina.connector.Response#addHeader`/`checkSpecialHeader`、`RequestResponseBodyMethodProcessor#handleReturnValue` → `writeWithMessageConverters` 的 MediaType 协商与 `StringHttpMessageConverter` 写出。

**例外/边界**：原文指出即便最终 Content-Type 是 JSON，**内容加工仍由 `StringHttpMessageConverter` 完成**；原文未涉及 `consumes`（请求侧 MediaType 约束）的用法，也未涉及 Jetty、Undertow 等其他容器或其他框架是否同样失效，以及 `ResponseEntity`、`@ResponseStatus` 等替代写法。

## 三、Body 转化

### 3.1 `No converter found for return value of type`

**症状**：非 Spring Boot 的 Spring MVC 工程中，`@RestController` 方法返回 POJO 即抛 `HttpMessageNotWritableException: No converter found for return value of type: class com.puzzles.Student`；返回 `String` 正常。特征：`pom.xml` 只有 `spring-webmvc`，没有任何 JSON 库。判断路径很清晰：先确认响应对象类型，再看候选转换器集合是否为空——为空即本错误，非空则问题出在别处（例如映射或参数绑定）。

**错误写法**：

```java
@RestController
public class HelloController {
    @GetMapping("/hi1")
    public Student hi1() { return new Student("xiaoming", 12); }   // 无 JSON 依赖
}
```

**正确写法**：

```xml
<dependency>
    <groupId>com.google.code.gson</groupId>
    <artifactId>gson</artifactId>
    <version>2.8.6</version>
</dependency>
```

**规则**：
- MUST 在非 Spring Boot 工程中显式引入 JSON 依赖（`gson` 或 `jackson-databind`），以注册 `GsonHttpMessageConverter` 或 `MappingJackson2HttpMessageConverter`。
- MUST NOT 假设"返回对象自动变 JSON"是框架内置能力：`AnnotationDrivenBeanDefinitionParser#getMessageConverters` 默认只注册 `ByteArrayHttpMessageConverter`、`StringHttpMessageConverter`、`ResourceHttpMessageConverter` 等，JSON 转换器由 `jackson2Present`/`gsonPresent` 决定。
- MUST 知悉探测方式为"Class 是否存在"：`gsonPresent = ClassUtils.isPresent("com.google.gson.Gson", classLoader)`，依赖有无直接改变候选转换器集合。
- MUST 排查该错误时先看 `AbstractMessageConverterMethodProcessor#getProducibleMediaTypes` 的 `producibleTypes` 是否为空，而不是先怀疑映射或返回类型。
- SHOULD 在接口上同时用 `produces` 声明可返回的 MediaType。

**原文依据**：第 11 讲·案例 1，`writeWithMessageConverters` 中 `if (body != null && producibleTypes.isEmpty())` 抛 `HttpMessageNotWritableException`，`getProducibleMediaTypes` 遍历 `this.messageConverters` 用 `canWrite` 收集可用 MediaType。

**例外/边界**：原文未涉及请求侧 `HttpMediaTypeNotSupportedException`，也未涉及 `@JsonProperty`、`@JsonIgnoreProperties(ignoreUnknown = true)`、`@JsonFormat`、`@JsonDeserialize` 等 Jackson 注解、`LocalDateTime` 反序列化，以及 `MultipartFile` 与 `multipart/form-data` 场景。

### 3.2 依赖变化导致返回 Body 悄然改变（`null` 字段是否序列化）

**症状**：代码未改，同一请求的响应从 `{"name":"xiaoming"}` 变为 `{"name":"xiaoming","age":null}`（或反向）。特征：先依赖 `gson`，后直接或间接引入 `jackson-databind`，且返回对象有 `null` 字段。排查要点是"依赖树变了、代码没变"，因此只看业务代码永远找不到原因，必须对比两次运行生效的转换器类型。

**错误写法**：

```java
@PostMapping("/hi2")
public Student hi2(@RequestBody Student student) { return student; }   // 序列化行为随生效转换器漂移
```

**正确写法**：

```java
@Data
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)   // 也可只加在 age 字段上
public class Student { private String name; private Integer age; }
```

```java
// 全局统一（非 Spring Boot 工程）
public HelloController(RequestMappingHandlerAdapter requestMappingHandlerAdapter) {
    for (HttpMessageConverter<?> converter : requestMappingHandlerAdapter.getMessageConverters()) {
        if (converter instanceof MappingJackson2HttpMessageConverter) {
            ((MappingJackson2HttpMessageConverter) converter).getObjectMapper()
                    .setSerializationInclusion(JsonInclude.Include.NON_NULL);
        }
    }
}
```

**规则**：
- MUST 在依赖变更后复核响应序列化行为：`if (jackson2Present) {...} else if (gsonPresent) {...}` 表明 Jackson 优先于 Gson，转换器会静默切换。
- MUST 显式声明 `null` 字段策略：`@JsonInclude(JsonInclude.Include.NON_NULL)`，或 `ObjectMapper#setSerializationInclusion(Include.NON_NULL)` 全局统一；MUST NOT 依赖工具默认值。
- MUST 知悉默认差异：`GsonHttpMessageConverter` 默认 `new Gson()`，其 `DEFAULT_SERIALIZE_NULLS` 表示默认**不**序列化 `null`；`MappingJackson2HttpMessageConverter` 用 `Jackson2ObjectMapperBuilder.json().build()`，Jackson 默认**会**序列化 `null`。
- MUST 在非 Spring Boot 工程中通过注入 `RequestMappingHandlerAdapter`、遍历 `getMessageConverters()` 定位 `MappingJackson2HttpMessageConverter`，再 `getObjectMapper()` 改全局配置。

**原文依据**：第 11 讲·案例 2，`AnnotationDrivenBeanDefinitionParser#getMessageConverters` 的 jackson 优先分支，`Gson()` 构造器的 `DEFAULT_SERIALIZE_NULLS`，以及原文列出的 Jackson 默认两项配置 `MapperFeature.DEFAULT_VIEW_INCLUSION` 与 `DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES`（即 `ObjectMapper` 的 `FAIL_ON_UNKNOWN_PROPERTIES`）。

**例外/边界**：原文未展开 `FAIL_ON_UNKNOWN_PROPERTIES` 的开关方向及其对反序列化未知字段的影响，也未涉及 `@JsonFormat`、`LocalDateTime` 等时间类型的序列化配置。

### 3.3 `Required request body is missing`（Body 流被重复读取）

**症状**：请求确实带 Body（Filter 日志已打印完整内容），`@RequestBody` 接口仍抛 `HttpMessageNotReadableException: Required request body is missing: public com.puzzles.Student com.puzzles.HelloController.hi3(com.puzzles.Student)`。特征：`Filter`、`Interceptor` 或切面中调用过 `request.getInputStream()`。这个错误最反直觉的地方在于"日志里明明有 Body"——日志本身正是凶手，读取动作把流消耗掉了。

**错误写法**：

```java
public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain) throws IOException, ServletException {
    String requestBody = IOUtils.toString(request.getInputStream(), "utf-8");   // 流被读完
    System.out.println("print request body in filter:" + requestBody);
    chain.doFilter(request, response);
}
```

**正确写法**：

```java
@ControllerAdvice
public class PrintRequestBodyAdviceAdapter extends RequestBodyAdviceAdapter {
    @Override
    public boolean supports(MethodParameter methodParameter, Type type,
                            Class<? extends HttpMessageConverter<?>> aClass) { return true; }

    @Override
    public Object afterBodyRead(Object body, HttpInputMessage inputMessage, MethodParameter parameter,
                                Type targetType, Class<? extends HttpMessageConverter<?>> converterType) {
        System.out.println("print request body in advice:" + body);
        return super.afterBodyRead(body, inputMessage, parameter, targetType, converterType);
    }
}
```

**规则**：
- MUST NOT 在 `Filter`/`Interceptor`/切面中通过 `HttpServletRequest#getInputStream()`（或 `getReader()`）读取请求 Body：请求体是一次性流，读完后 `@RequestBody` 无数据可读。
- MUST 需要统一记录或校验请求体时实现 `RequestBodyAdviceAdapter`（配 `@ControllerAdvice`），覆写 `supports` 与 `afterBodyRead`；其入参 `body` 已是解析后的对象，不再与 `@RequestBody` 争抢流。
- MUST 知悉报错链路：`RequestResponseBodyMethodProcessor#readWithMessageConverters` 在 `arg == null && checkRequired(parameter)` 时抛 `HttpMessageNotReadableException`，`checkRequired` 判定为 `requestBody != null && requestBody.required() && !parameter.isOptional()`。
- MUST 知悉"无 Body"的判定在 `EmptyBodyCheckingHttpInputMessage` 构造器用 `PushbackInputStream#read()` 是否 `-1` 完成（读出的字节 `unread(b)` 归还），故流被上游读空必然判为无 Body。
- SHOULD NOT 把自定义可重复读的 `HttpServletRequestWrapper` 当常规手段——原文只给出"去掉读取"与"改用 Advice"两种修正。

**原文依据**：第 11 讲·案例 3，`AbstractMessageConverterMethodArgumentResolver#readWithMessageConverters` 在 `message.hasBody()` 为 false 时返回 `null` 并被 `checkRequired` 判为必选而报错；Advice 执行点为 `beforeBodyRead` → 转换器 `read` → `afterBodyRead`。

**例外/边界**：原文未涉及 `RequestResponseBodyAdviceChain` 中多个 Advice 的执行顺序，也未涉及 `multipart/form-data` 下 `MultipartFile` 的解析路径，以及自定义 `HandlerMethodArgumentResolver` 自行读取 Body 的冲突。

## 自查清单

- [ ] `@PathVariable` 取值可能含 `/` 时，是否改用 `/**` + `HandlerMapping.PATH_WITHIN_HANDLER_MAPPING_ATTRIBUTE`/`BEST_MATCHING_PATTERN_ATTRIBUTE` + `AntPathMatcher#extractPathWithinPattern`，而非 `getRequestURI().split(...)`？
- [ ] 是否所有 `@RequestParam`/`@PathVariable` 都显式写出参数名，不依赖 `-parameters`/`debug` 编译信息？
- [ ] 每个 `@RequestParam` 是否明确了可选/必选？可选参数是否用了 `required = false` 或 `defaultValue`，且未使用基本类型？
- [ ] 每个非 `String` 参数是否都有可用转换器与匹配格式？自定义格式日期是否标注 `@DateTimeFormat(pattern = ...)`？
- [ ] 用 `@RequestHeader` 接收全部 Header 时，是否使用 `MultiValueMap`/`HttpHeaders` 而非 `Map`？
- [ ] 从 Header 容器取值时 key 的大小写是否与请求一致（或已改用 `HttpHeaders`）？
- [ ] 是否避免用 `HttpServletResponse#addHeader` 设置 `Content-Type`，改用 `produces` 或 `Accept` 约束？
- [ ] 非 Spring Boot 工程的 JSON 依赖（`jackson-databind`/`gson`）是否已显式引入，返回 POJO 的接口不再出现 `No converter found for return value of type`？
- [ ] `null` 字段策略是否显式声明（`@JsonInclude(JsonInclude.Include.NON_NULL)` 或 `setSerializationInclusion`），以抵抗转换器从 Gson 切到 Jackson？
- [ ] 是否确认没有 `Filter`/`Interceptor`/切面读取过 `request.getInputStream()`，统一记录请求体已改为 `RequestBodyAdviceAdapter#afterBodyRead`？
