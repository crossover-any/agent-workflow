# 分册 03-07：RestTemplate 与 Spring Test

> 来源：傅健《Spring 编程常见错误 50 例》第 21–23 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、RestTemplate

### 1.1 用普通 Map 提交表单，被当成 JSON 请求体发送
**症状**：调用 `RestTemplate` 的 `postForObject`/`postForEntity` 提交表单参数，服务端返回 400，且报错指向「缺少某个表单参数」；抓包可见请求体是 JSON（如 `{"para1":"001","para2":"002"}`）而不是 `para1=001&para2=002`。机械特征：请求体的类型是 `HashMap`（或任何非 `MultiValueMap` 的 `Map`），接收端用 `@RequestParam` 取值。
**错误写法**：
```java
Map<String, Object> paramMap = new HashMap<String, Object>();
paramMap.put("para1", "001");
paramMap.put("para2", "002");
String result = template.postForObject("http://localhost:8080/hi", paramMap, String.class);
```
**正确写法**：
```java
MultiValueMap<String, Object> paramMap = new LinkedMultiValueMap<String, Object>();
paramMap.add("para1", "001");
paramMap.add("para2", "002");
String result = template.postForObject("http://localhost:8080/hi", paramMap, String.class);
```
**规则**：
- MUST 用 `MultiValueMap`（通常是 `LinkedMultiValueMap`）承载表单参数，而不是普通 `HashMap`。
- MUST NOT 假设「写了 `Map` 就会以表单形式提交」；表单编解码由 Body 的实际类型决定。
- SHOULD 在写请求前先确认 Body 类型会命中哪个 `HttpMessageConverter`，而不是凭直觉推断。
- SHOULD 在「服务端说参数缺失、客户端说自己传了」时，先用抓包或调试查看实际发出的请求体与请求头，再回头改代码，不要凭对框架默认行为的想象下结论。
**原文依据**：第 21 讲·案例 1，`RestTemplate.HttpEntityRequestCallback#doWithRequest` 会遍历 `HttpMessageConverter` 选择能写当前 Body 的转换器；`FormHttpMessageConverter#canWrite` 的第一句就是 `if (!MultiValueMap.class.isAssignableFrom(clazz)) return false;`，因此普通 `HashMap` 只能落到 Jackson 的 `AbstractJackson2HttpMessageConverter#canWrite`，最终以 JSON 请求体发出，服务端取不到任何表单参数。
**例外/边界**：原文未涉及 `RestTemplate` 的超时配置（`@Bean` + `ClientHttpRequestFactory`）、`RestTemplateBuilder`、`StringHttpMessageConverter` 默认字符集、`@LoadBalanced`、`getForObject`/`postForEntity`/`exchange` 之间的选择，以及 `multipart` 请求（`isMultipart` 分支）与文件上传；原文仅指出 `FormHttpMessageConverter#write` 内部会按 `isMultipart` 分流到 `writeMultipart` 或 `writeForm`。

### 1.2 URL 中的 `#` 被当作 Fragment 截断
**症状**：查询参数里含 `#` 时，服务端只收到 `#` 之前的部分。例如请求 `http://localhost:8080/hi?para1=1#2`，接口返回 `helloworld:1` 而非期望的 `helloworld:1#2`。机械特征：URL 字符串里出现 `#`，且直接把该字符串交给 `RestTemplate` 的 `exchange`/`getForObject`/`getForEntity`。
**错误写法**：
```java
String url = "http://localhost:8080/hi?para1=1#2";
HttpEntity<?> entity = new HttpEntity<>(null);
HttpEntity<String> response = restTemplate.exchange(url, HttpMethod.GET, entity, String.class);
```
**正确写法**：
```java
String url = "http://localhost:8080/hi?para1=1#2";
UriComponentsBuilder builder = UriComponentsBuilder.fromHttpUrl(url);
URI uri = builder.build().encode().toUri();
HttpEntity<?> entity = new HttpEntity<>(null);
HttpEntity<String> response = restTemplate.exchange(uri, HttpMethod.GET, entity, String.class);
```
**规则**：
- MUST 在 URL 含 `#` 等特殊字符时，用 `UriComponentsBuilder#fromHttpUrl` 组装 URL，并把结果以 `URI` 而不是 `String` 传给 `RestTemplate`。
- MUST NOT 用 `UriComponentsBuilder#fromUriString` 处理这类含 `#` 的 HTTP URL。
- SHOULD 记住 URL 结构 `protocol://hostname[:port]/path/[?query]#fragment`：`?` 之后是 Query（用 `&` 分隔、`=` 连接名与值），`#` 之后是 Fragment（锚点），两者语义不同。
**原文依据**：第 21 讲·案例 2，`UriComponentsBuilder#fromUriString` 使用 `URI_PATTERN` 解析，会把 `#` 后的内容用 `matcher.group(13)` 取成 Fragment 并调用 `builder.fragment(fragment)`，于是 `para1` 只拿到 `1`；而 `UriComponentsBuilder#fromHttpUrl` 使用的 `HTTP_URL_PATTERN` 只解析 Query（`matcher.group(10)`）而不解析 Fragment，所以 `para1` 能拿到完整的 `1#2`。
**例外/边界**：原文只讨论了 `#` 这一种特殊字符，未穷举其他需转义字符；原文未涉及 `RestTemplate` 的 `Accept`/`Content-Type` 头设置与消息转换器定制。

### 1.3 多次 URL Encode 导致参数被重复编码
**症状**：服务端收到的中文或空格参数变成 `%E5%BC%80%E5%8F%91...` 这样的百分号序列。例如期望 `helloworld:开发测试 001`，实际得到 `helloworld:%E5%BC%80%E5%8F%91%E6%B5%8B%E8%AF%95001`。机械特征：先用 `UriComponentsBuilder#toUriString()` 生成 `String` URL（此时已编码一次），再把该 `String` 交给 `RestTemplate`（框架再编码一次）。
**错误写法**：
```java
UriComponentsBuilder builder = UriComponentsBuilder.fromHttpUrl("http://localhost:8080/hi");
builder.queryParam("para1", "开发测试 001");
String url = builder.toUriString();
ResponseEntity<String> forEntity = restTemplate.getForEntity(url, String.class);
```
**正确写法**：
```java
UriComponentsBuilder builder = UriComponentsBuilder.fromHttpUrl("http://localhost:8080/hi");
builder.queryParam("para1", "开发测试 001");
URI url = builder.encode().build().toUri();
ResponseEntity<String> forEntity = restTemplate.getForEntity(url, String.class);
```
**规则**：
- MUST 保证 URL 只被编码一次：要么交出已编码的 `URI`，要么交出未编码的模板字符串，二者不可混用。
- MUST NOT 把 `UriComponentsBuilder#toUriString()` 的结果（已 `encode()`）再交给 `RestTemplate` 处理。
- SHOULD 在传参时统一用 `builder.encode().build().toUri()` 产出 `URI`，避免「String → URI」的二次转化。
**原文依据**：第 21 讲·案例 3，`UriComponentsBuilder#toUriString` 在 `uriVariables` 为空时执行 `build().encode().toUriString()`，`encode()` 内部走 `encode(StandardCharsets.UTF_8)`，已完成一次编码；随后 `restTemplate.getForEntity(url, String.class)` 收到 `String` 会再编码一次，两次编码叠加后服务端解不出来。
**例外/边界**：原文未涉及编码字符集的自定义（默认 UTF-8）与 `DefaultUriBuilderFactory` 等替代方案；原文强调「正确的方式并非这次解析的重点」，未逐行解析 `encode()` 的内部实现。

### 1.4 案例小结（三条可直接执行的约定）
**规则**：
- MUST 提交表单用 `MultiValueMap`，提交 JSON 才用普通对象或 `Map`，不要指望同一个 `Map` 兼顾两种语义。
- MUST 处理含 `#` 的 URL 时选用 `UriComponentsBuilder#fromHttpUrl`，不要用 `fromUriString`。
- MUST NOT 在「String URL」与「`URI` 对象」之间反复转换，转换一次就可能多编码一次。
**原文依据**：第 21 讲·重点回顾，原文把三点归纳为：表单数据要用 `MultiValueMap` 而非普通 `HashMap`；带 Query 参数且含特殊字符时用 `fromHttpUrl` 规避；避免多次转化导致的多次编码。
**例外/边界**：原文未涉及微服务场景下 `@LoadBalanced`、超时与重试、连接池等生产化配置，也未讨论 `RestTemplate` 与 `WebClient` 的取舍。

## 二、Spring Test

### 2.1 `@ImportResource` 写无前缀路径，测试时加载不到资源
**症状**：`main()` 启动应用一切正常，同一个 `@SpringBootTest` 测试却失败，报 `FileNotFoundException: Could not open ServletContext resource [/spring.xml]`。机械特征：配置类上写着 `@ImportResource(locations = {"spring.xml"})`（无 `classpath:` 前缀），而 `spring.xml` 只放在 `src/main/resources` 下。
**错误写法**：
```java
@Configuration
@ImportResource(locations = {"spring.xml"})
public class Config {
}

@SpringBootTest
class ApplicationTests {
    @Autowired
    public HelloController helloController;

    @Test
    public void testController() throws Exception {
        Assert.notNull(helloController.hi(), "not null");
    }
}
```
**正确写法**：
```java
@Configuration
@ImportResource(locations = {"classpath:spring.xml"})
public class Config {
}
```
**规则**：
- MUST 在 `@ImportResource` 的 `locations` 中显式写出资源前缀（如 `classpath:`），不要写裸路径 `spring.xml`。
- MUST NOT 让资源的加载方式取决于当前 `ApplicationContext` 的实现类型——裸路径会随上下文类型解析成不同 `Resource`。
- SHOULD 把 XML/属性等外部资源统一按 `classpath:` 定位，使应用启动与测试走同一条加载路径。
- MUST NOT 依赖 `src/main/resources` 下的文件在测试中以 `ServletContext` 路径被找到：编译后这些文件位于 `target/classes`，并不存在 `resources` 这一层目录，只有 `META-INF/resources`、`resources`、`static`、`public`、`src/main/webapp` 等位置才会被尝试。
- SHOULD 把「同一份配置在 `main()` 与测试中加载结果不同」优先归因到资源定位方式，而不是先怀疑 Spring Test 本身。
**原文依据**：第 22 讲·案例 1，应用启动时 `spring.xml` 由 `ClassPathResource#getInputStream` 加载成功；测试时却变成 `ServletContextResource`，走 `MockServletContext#getResourceAsStream` → `getResourceLocation()`，依次尝试 `classpath:META-INF/resources`、`classpath:resources`、`classpath:static`、`classpath:public`、`src/main/webapp` 都找不到（编译后 `src/main/resources` 下的文件并不带 `resources` 目录），最终 `ServletContextResource#getInputStream` 抛 `FileNotFoundException`。原文结论是：这表面是测试问题，实际是 `ImportResource` 的用法问题，加了 `classpath:` 后资源类型回到 `ClassPathResource` 即可加载。
**例外/边界**：原文另外提到两条绕过路径——在加载目录中放置 `spring.xml`（如新建 `src/main/webapp` 放一份，或在 `src/main/resources` 下再建 `resources` 目录放进去）；并明确不推荐无前缀的绝对路径写法。原文未涉及 `@SpringBootTest` 的 `webEnvironment`、`@WebMvcTest`、`@DataJpaTest`、`MockMvc`、`TestRestTemplate`、`@TestConfiguration`、`@ActiveProfiles`、`@Sql`、`@Transactional` 回滚等测试注解。

### 2.2 `@MockBean` 让上下文缓存键不同，测试反复重建 Spring Context
**症状**：多个测试类批量运行时 Spring Context 被反复启动，测试总耗时明显偏高；单个测试类跑起来却很快。机械特征：多个 `@SpringBootTest` 测试类各自声明了**不同**的 `@MockBean`（或 `@SpyBean`）字段。
**错误写法**：
```java
@SpringBootTest
class ServiceOneTests {
    @MockBean
    ServiceOne serviceOne;
    @Test public void test() { System.out.println(serviceOne); }
}

@SpringBootTest
class ServiceTwoTests {
    @MockBean
    ServiceTwo serviceTwo;
    @Test public void test() { System.out.println(serviceTwo); }
}
```
**正确写法**：
```java
public class ServiceTests {
    @MockBean ServiceOne serviceOne;
    @MockBean ServiceTwo serviceTwo;
}

@SpringBootTest
class ServiceOneTests extends ServiceTests {
    @Test public void test() { System.out.println(serviceOne); }
}

@SpringBootTest
class ServiceTwoTests extends ServiceTests {
    @Test public void test() { System.out.println(serviceTwo); }
}
```
**规则**：
- MUST 知道 `@MockBean`/`@SpyBean` 会参与上下文缓存键，因此它会直接影响上下文能否被复用。
- SHOULD 把需要 Mock 的 Bean 集中声明在一个公共父类或统一配置处，使各测试类构建出相同的缓存键。
- MUST NOT 为了「省事」在每个测试类里随意新增一个 `@MockBean` 字段——这等价于给该类单独准备一份上下文。
- MUST NOT 把上下文重建直接判定为 Bug；这是 `@MockBean` 差异导致的正常现象，需要先定位差异来源再决定是否优化。
- SHOULD 在集中 Mock 定义提速之后，逐个确认各测试类仍能覆盖原有断言，不要为了复用上下文而削弱测试意图。
**原文依据**：第 22 讲·案例 2，Spring Test 用 `DefaultCacheAwareContextLoaderDelegate#loadContext` 以 `MergedContextConfiguration` 为 Key 缓存上下文；`MergedContextConfiguration#hashCode()` 参与计算的元素包括 `locations`、`classes`、`contextInitializerClasses`、`activeProfiles`、`propertySourceLocations`、`propertySourceProperties`、`contextCustomizers`、`parent`、`contextLoader`。本案例差异出在 `contextCustomizers`：`MockitoContextCustomizerFactory#createContextCustomizer` 用 `DefinitionsParser` 解析测试类，把 `@MockBean`/`@SpyBean` 转成 `MockDefinition` 放进 `ContextCustomizer`，两个测试类的定义不同，Key 就不同，上下文无法复用。原文修正方式是把 `@MockBean` 收敛到公共父类，改后上下文只创建一次。
**例外/边界**：原文提到也可以用 Mockito 手工实现类似功能来提速，但未给出具体做法；原文提醒集中声明 Mock 后「要格外注意这样是否还能满足你的测试需求」。原文未涉及 `@DirtiesContext`、`@Transactional` 在测试中的回滚、`@Sql`、测试配置覆盖、上下文缓存统计与清理策略。

### 2.3 上下文复用条件自查（缓存键组成）
**症状**：本可共用的上下文却被拆成多份，或反过来以为改配置不影响缓存。机械特征：改动测试类上的 `locations`/`classes`/`activeProfiles`/`propertySourceLocations`/`propertySourceProperties`/`contextInitializerClasses`/`contextCustomizers`/`parent`/`contextLoader` 任意一项后，观察不到缓存行为的变化预期。
**规则**：
- MUST 在评估「测试变慢」时，逐项核对 `MergedContextConfiguration#hashCode()` 覆盖的元素，定位是哪一个元素在测试类之间不一致。
- MUST 把 `contextCustomizers` 视为主要嫌疑项：它由 `@MockBean`/`@SpyBean` 的解析结果生成，最容易在不同测试类之间产生差异。
- SHOULD 在需要共享上下文时，保持上述元素在各测试类之间完全一致（包括 Mock 定义集合）。
**原文依据**：第 22 讲·案例 2 对 `MergedContextConfiguration#hashCode()` 的引用，以及原文给出的官方文档链接（`testcontext-ctx-management-caching`）——只要这些元素中任何一个不同，就会重新创建上下文。
**例外/边界**：原文只列了参与哈希的元素，未给出「哪些改动可以安全忽略」的判定表，也未讨论上下文缓存淘汰与内存占用。

## 三、补充篇答疑要点

### 3.1 第 21 课答疑：`@RequestParam` 为什么能同时接住 Query 与 Form 参数
**症状**：同一个 `@RequestParam("para1") String para1` 接口，用查询参数访问能拿到值，用表单提交也能拿到值，于是怀疑注解有「两种模式」。机械特征：接口签名只写 `@RequestParam`，调用方既有 `?para1=...` 的 GET，也有 `application/x-www-form-urlencoded` 的 POST。
**正确写法**：
```java
@RequestMapping(path = "hi", method = RequestMethod.GET)
public String hi(@RequestParam("para1") String para1) {
    return "helloworld:" + para1;
}
```
**规则**：
- MUST 知道 `@RequestParam` 的语义是「request parameters」，它映射查询参数、表单数据以及 multipart 请求中的 part，不必为表单另写一个方法签名。
- SHOULD 在排查参数取不到的问题时，先确认参数有没有进入 Servlet 的 `parameters` 映射，再怀疑注解用法。
- MUST NOT 把「`@RequestParam` 能接表单」理解成「普通 `Map` 请求体也能当表单」——用 `RestTemplate` 发表单时，Body 必须由 `MultiValueMap` 承载（见 1.1）。
**原文依据**：第 23 讲·第 21 课答疑，`@RequestParam` 的 API 文档说明 Servlet API 把查询参数与表单数据合并进一个叫 `parameters` 的 map；源码上两者都由 `RequestParamMethodArgumentResolver` 解析，`org.apache.catalina.connector.Request#parseParameters` 中查询参数走 `parameters.handleQueryParameters()`，表单（`application/x-www-form-urlencoded`）走 `parameters.processParameters(formData, 0, len)`，最终都存进 `Parameters#paramHashValues`。
**例外/边界**：原文只说明「都会存到同一个位置」，未讨论 `multipart/form-data` 场景下 part 的具体解析细节，也未讨论同名参数多值时的取值规则。

### 3.2 第 22 课答疑：Resource 类型由 `DefaultResourceLoader#getResource` 决定
**症状**：同一个 `@ImportResource(locations = {...})`，只改了字符串写法，加载出的资源类型就从 `ServletContextResource` 变成 `ClassPathResource`。机械特征：`locations` 中的字符串是否以 `classpath:` 开头。
**错误写法**：
```java
@ImportResource(locations = {"spring.xml"})            // → ServletContextResource
```
**正确写法**：
```java
@ImportResource(locations = {"classpath:spring.xml"})  // → ClassPathResource
```
**规则**：
- MUST 依据 `DefaultResourceLoader#getResource` 的分支来预判资源类型：以 `/` 开头走 `getResourceByPath`；以 `classpath:` 开头走 `new ClassPathResource(...)`；否则先按 `new URL(location)` 尝试，失败后回落到 `getResourceByPath`。
- MUST 记住「无前缀路径」的最终类型取决于当前 `ApplicationContext`：`WebApplicationContextResourceLoader#getResourceByPath` 在 `applicationContext.getServletContext() != null` 时返回 `ServletContextResource`，否则走父类实现。
- SHOULD 在书写资源位置时一律显式声明前缀，让类型与上下文类型解耦。
**原文依据**：第 23 讲·第 22 课答疑，`DefaultResourceLoader#getResource` 的分支逻辑解释了 `classpath:spring.xml` 命中 `CLASSPATH_URL_PREFIX` 分支创建 `ClassPathResource`；`spring.xml` 因 `new URL(location)` 抛 `MalformedURLException` 而回落到 `getResourceByPath()`，最终经 `WebApplicationContextResourceLoader#getResourceByPath` 返回 `ServletContextResource`——「不同的格式创建的资源不同，加载逻辑也不同」。
**例外/边界**：原文未涉及 `FileUrlResource`/`UrlResource` 在测试中的具体行为差异，也未涉及除 `@ImportResource` 之外其他接受 location 字符串的注解。

### 3.3 相邻篇（第 18–20 课）答疑要点（归属 06 分册）
**规则**：
- MUST 知道 `RedisTemplate` 与 `StringRedisTemplate` 由 `spring-boot-autoconfigure` 的 `RedisAutoConfiguration` 提供，条件为 `@ConditionalOnClass(RedisOperations.class)`、`@ConditionalOnMissingBean`、`@ConditionalOnSingleCandidate(RedisConnectionFactory.class)`。
- MUST 知道自动配置类通过 `META-INF/spring.factories` 注册，由 `@SpringBootApplication` 间接引入的 `@EnableAutoConfiguration` → `AutoConfigurationImportSelector` 在启动时导入（`ConfigurationClassPostProcessor` → `ConfigurationClassParser` → `ConfigurationClassParser.DeferredImportSelectorHandler`）。
- MUST 在需要「对 `Exception` 回滚、但不对 `RuntimeException` 回滚」时同时写 `@Transactional(rollbackFor = Exception.class, noRollbackFor = RuntimeException.class)`。
- MUST NOT 把 `@Transactional(propagation = Propagation.REQUIRES_NEW)` 改成默认传播行为；默认是 `REQUIRED`，在有外部事务时会加入原事务、继续持有原来的 `DataSource`。
**原文依据**：第 23 讲·第 18/19/20 课答疑的结论。
**例外/边界**：这三条属于第 18–20 讲内容，本册只作交叉索引；其详细案例见 [06-Data与事务.md](06-Data与事务.md)。

## 自查清单

- [ ] 提交表单时 Body 用的是 `MultiValueMap`/`LinkedMultiValueMap`，而不是 `HashMap`。
- [ ] 没有把「普通 `Map` 请求体」当成表单提交，并能说出它会落到 Jackson 的 `AbstractJackson2HttpMessageConverter` 上。
- [ ] URL 含 `#` 时使用 `UriComponentsBuilder#fromHttpUrl`，未使用 `UriComponentsBuilder#fromUriString`。
- [ ] 传给 `RestTemplate` 的是 `URI` 对象或未编码的模板字符串，不存在 `toUriString()` 结果再交给 `RestTemplate` 的二次编码。
- [ ] `@ImportResource` 的 `locations` 全部带 `classpath:` 前缀，没有裸路径。
- [ ] 能说出裸路径为什么在测试中变成 `ServletContextResource`（`DefaultResourceLoader#getResource` 的回落分支 + `WebApplicationContextResourceLoader#getResourceByPath`）。
- [ ] 知道 `MergedContextConfiguration` 是上下文缓存 Key，并逐项核对过 `locations`/`classes`/`activeProfiles`/`propertySourceLocations`/`propertySourceProperties`/`contextInitializerClasses`/`contextCustomizers`/`parent`/`contextLoader`。
- [ ] `@MockBean`/`@SpyBean` 声明集中统一，避免仅因 Mock 定义不同而重建 Spring Context。
- [ ] 没有把 `@MockBean` 引起的上下文重建当成框架 Bug，也没有在未确认测试需求前强行合并 Mock 定义。
- [ ] 知道 `@RequestParam` 同时覆盖查询参数与表单参数（都存进 `Parameters#paramHashValues`）。
- [ ] 本册未涉及的测试能力（`@WebMvcTest`/`@DataJpaTest`/`MockMvc`/`TestRestTemplate`/`@TestConfiguration`/`@DirtiesContext`/`@Sql`/`@ActiveProfiles`/`@Transactional` 测试回滚）在需要时另行查证，未凭本册推断。
