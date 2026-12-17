# 分册 03-05：Spring Security 与异常处理

> 来源：傅健《Spring 编程常见错误 50 例》第 15–17 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Spring Security

### 1.1 遗忘 PasswordEncoder（`There is no PasswordEncoder mapped for the id "null"`）

**症状**：项目引入 `spring-boot-starter-security` 后，配置类里用 `auth.inMemoryAuthentication().withUser("admin").password("pass").roles("ADMIN")` 这样的明文密码注册用户，且**没有**定义任何 `PasswordEncoder` 类型的 Bean。应用能正常启动（日志显示 `Started Application`），但一发起请求（例如访问 `/admin` 并登录）就抛 `java.lang.IllegalArgumentException: There is no PasswordEncoder mapped for the id "null"`。

**错误写法**：

```java
@Configuration
public class MyWebSecurityConfig extends WebSecurityConfigurerAdapter {
    // 故意注释掉 PasswordEncoder Bean

    @Override
    protected void configure(AuthenticationManagerBuilder auth) throws Exception {
        auth.inMemoryAuthentication()
                .withUser("admin").password("pass").roles("ADMIN"); // 明文密码，无前缀
    }

    @Override
    protected void configure(HttpSecurity http) throws Exception {
        http.authorizeRequests()
                .antMatchers("/admin/**").hasRole("ADMIN")
                .anyRequest().authenticated()
                .and()
                .formLogin().loginProcessingUrl("/login").permitAll()
                .and().csrf().disable();
    }
}
```

**正确写法**：

```java
@Configuration
public class MyWebSecurityConfig extends WebSecurityConfigurerAdapter {

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(); // 或自定义 PasswordEncoder，实现 encode()/matches()
    }

    @Override
    protected void configure(AuthenticationManagerBuilder auth) throws Exception {
        auth.inMemoryAuthentication()
                .withUser("admin").password(passwordEncoder().encode("pass")).roles("ADMIN");
    }
}
```

等价的另一种修正方式（在存储密码上带加密算法前缀，让 `DelegatingPasswordEncoder` 能按 id 选出 Encoder）：

```java
auth.inMemoryAuthentication()
        .withUser("admin").password("{noop}pass").roles("ADMIN"); // 等价于指定 NoOpPasswordEncoder
// 或
auth.inMemoryAuthentication()
        .withUser("admin").password("{MD5}pass").roles("ADMIN");  // 指定 MD5 算法
```

**规则**：
- MUST 在启用 Spring Security 的项目中显式提供一个 `PasswordEncoder` 类型的 Bean，或在每个存储密码上写明 `{id}` 算法前缀；两者都没有时，`UnmappedIdPasswordEncoder` 必然抛 `IllegalArgumentException`。
- MUST NOT 以“应用能启动”判断 Spring Security 配置正确；本案例中启动成功，错误只在认证请求发生时暴露。
- MUST NOT 在存储密码中保留明文而无前缀（如 `.password("pass")`），这既触发 `no PasswordEncoder for the id "null"`，也意味着密码未加密存储。
- SHOULD 优先选择“自定义 `PasswordEncoder` Bean”而非逐个密码加前缀，因为给每个密码加前缀既麻烦也不通用；只有当不同用户确实需要不同加密算法时，才采用前缀方式。
- MUST NOT 依赖 `DelegatingPasswordEncoder` 的默认兜底行为来“通过”认证：其默认 `encodingId` 为 `bcrypt`，但 `defaultPasswordEncoderForMatches` 是 `UnmappedIdPasswordEncoder`，`matches()` 直接抛异常而非返回 false。
- SHOULD 理解 `PasswordEncoder` 的 `encode()` 与 `matches()` 两个方法分别承担“加密存储”和“按存储算法比对用户输入”的职责，禁止把比对简化成明文字符串相等。

**原文依据**：第 15 讲·案例 1（遗忘 PasswordEncoder），原文结论：新版本 Spring Security 必须提供 `PasswordEncoder`，因为密码需要加密存储，比对时必须依据存储密码的加密算法，所以官方强制要求而不能默认提供一个。

**例外/边界**：原文明确提到“使用存储密码前缀指定算法”这一种可行修正（如 `{MD5}pass`、`{noop}pass`），并指出当需求是“不同用户有不同加密方式”时这种方式“或许也是不错的”；除该场景外，原文未涉及其他免写 `PasswordEncoder` 的边界。

### 1.2 角色缺少 `ROLE_` 前缀导致授权始终失败

**症状**：URL 规则用 `antMatchers("/admin/**").hasRole("ADMIN")`，用户 A 通过 `.roles("ADMIN")` 注册可以访问，用户 B 通过自定义 `UserDetails#getAuthorities()` 返回 `new SimpleGrantedAuthority("ADMIN")` 注册却始终被拒绝（登录后仍无法访问 `/admin`）。两个用户“角色看起来一样”，结果却一个通过一个 `ACCESS_DENIED`。

**错误写法**：

```java
@Override
protected void configure(AuthenticationManagerBuilder auth) throws Exception {
    auth.inMemoryAuthentication()
            .withUser("fujian").password("pass").roles("USER")
            .and()
            .withUser("admin1").password("pass").roles("ADMIN")   // 实际存成 ROLE_ADMIN
            .and()
            .withUser(new UserDetails() {
                @Override
                public Collection<? extends GrantedAuthority> getAuthorities() {
                    return Arrays.asList(new SimpleGrantedAuthority("ADMIN")); // 实际存成 ADMIN
                }
                @Override
                public String getUsername() { return "admin2"; }
                // 省略其他非关键实现方法
            });
}
```

**正确写法**：

```java
@Override
public Collection<? extends GrantedAuthority> getAuthorities() {
    return Arrays.asList(new SimpleGrantedAuthority("ROLE_ADMIN")); // 手动补上 ROLE_ 前缀
}
```

**规则**：
- MUST 在通过 `SimpleGrantedAuthority`、`UserDetails#getAuthorities()`、`.authorities(...)` 等“任意设置角色”的接口配置角色时，自行判断是否需要补 `ROLE_` 前缀；只有当使用 `.roles("ADMIN")` 这类会自动加前缀的 API 时才不需要手写。
- MUST NOT 把 `ADMIN` 与 `ROLE_ADMIN` 视为同一角色：`User.UserBuilder#roles()` 会对每个角色断言 `!role.startsWith("ROLE_")` 并自动加上 `ROLE_`，而 `User.UserBuilder#authorities()`（含 `withUserDetails` 路径）原样保存，两者最终存储的授权值不同。
- MUST NOT 用“两个用户配置的角色字面量相同”推断授权结果相同；必须核对最终进入 `UsernamePasswordAuthenticationToken` 的 `GrantedAuthority` 字符串。
- SHOULD 在排查“角色控制不生效/登录被拒”时，先检查前缀：授权判定走 `SecurityExpressionRoot#hasAnyAuthorityName`，它用默认前缀 `ROLE_`（`SecurityExpressionRoot#defaultRolePrefix`）把待匹配角色拼成 `ROLE_ADMIN`，再与 `getAuthoritySet()` 的集合做 `contains`，集合里是 `ADMIN` 时结果必然为 `false`。
- MUST NOT 通过关闭鉴权（如去掉 `hasRole`、改 `permitAll`）来绕过前缀问题，那会丢失角色控制。
- SHOULD 记住不同 API 对角色前缀的处理不一致，判断方式只能是查看源码或依赖经验；对任何“自定义 `UserDetails`/自定义 `GrantedAuthority`”的角色赋值都要显式确认前缀。

**原文依据**：第 15 讲·案例 2（`ROLE_` 前缀与角色），原文结论：`ROLE_` 前缀在 Spring Security 中非常重要，使用可随意设置角色的接口时必须注意是否要加前缀，角色设置失败时首先关注是否忘了加前缀。

**例外/边界**：原文指出 Spring 在很多角色设置上已尽量自动加前缀，因此并非所有接口都需要手写；哪些接口自动加、哪些不自动加，原文未给出清单，只说明需查源码或凭经验核实。

## 二、Spring Exception

### 2.1 在 Filter 中直接抛异常，`@RestControllerAdvice` 不生效

**症状**：`Filter#doFilter()` 中校验失败时直接 `throw new NotAllowException()`（`RuntimeException` 子类），同时存在 `@RestControllerAdvice` + `@ExceptionHandler(NotAllowException.class)` 的全局处理器。控制台只打印 `throw NotAllowException`，既没有进入 `@ExceptionHandler`（无 `403` 输出），也没有返回 `{"resultCode": 403}`。

**错误写法**：

```java
@WebFilter
@Component
public class PermissionFilter implements Filter {
    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest httpServletRequest = (HttpServletRequest) request;
        String token = httpServletRequest.getHeader("token");
        if (!"111111".equals(token)) {
            System.out.println("throw NotAllowException");
            throw new NotAllowException(); // 过滤器内抛出，统一异常处理不会介入
        }
        chain.doFilter(request, response);
    }
}

@RestControllerAdvice
public class NotAllowExceptionHandler {
    @ExceptionHandler(NotAllowException.class)
    @ResponseBody
    public String handle() {
        System.out.println("403");
        return "{\"resultCode\": 403}";
    }
}
```

**正确写法**：

```java
@WebFilter
@Component
public class PermissionFilter implements Filter {
    @Autowired
    @Qualifier("handlerExceptionResolver")
    private HandlerExceptionResolver resolver; // 注入 Spring MVC 的异常解析器

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest httpServletRequest = (HttpServletRequest) request;
        HttpServletResponse httpServletResponse = (HttpServletResponse) response;
        String token = httpServletRequest.getHeader("token");
        if (!"111111".equals(token)) {
            System.out.println("throw NotAllowException");
            resolver.resolveException(httpServletRequest, httpServletResponse, null, new NotAllowException());
            return; // 手动解析后必须终止链路，不要再 chain.doFilter
        }
        chain.doFilter(request, response);
    }
}
```

**规则**：
- MUST NOT 依赖 `@ControllerAdvice`/`@RestControllerAdvice` 的 `@ExceptionHandler` 去处理 `Filter`（含 `@WebFilter` 过滤器）中抛出的异常：统一异常处理发生在 `DispatcherServlet#doDispatch()` 内部，而执行到那里时所有过滤器已经执行完毕。
- MUST 在 `Filter` 中自行 `try-catch` 捕获异常，并注入 `@Qualifier("handlerExceptionResolver") HandlerExceptionResolver` 后调用 `resolveException(request, response, null, ex)` 复用 MVC 的异常解析链路；解析完成后 MUST 直接 `return`，不再继续 `chain.doFilter()`。
- MUST NOT 认为 `Filter` 抛出的异常会像 Controller 异常一样被自动翻译成响应体：异常在过滤器阶段逸出时，MVC 的 `processHandlerException` 根本没有机会执行。
- SHOULD 记住异常解析器集合来自 `DispatcherServlet#initHandlerExceptionResolvers()`，它收集容器内所有 `HandlerExceptionResolver` 类型的 Bean 并排序，因此手工 `resolveException` 与容器内注册的 `ExceptionHandlerExceptionResolver` 使用的是同一套解析器。
- MUST NOT 在排查“`@ExceptionHandler` 没生效”时只怀疑注解写错；先确认异常抛出的位置是否在 `DispatcherServlet` 的 `doDispatch()` 覆盖范围之内（过滤器、`Filter` 之外的 Servlet 层组件都不在其中）。
- SHOULD 清楚 `@ControllerAdvice` 中的 `@ExceptionHandler` 是在 `ExceptionHandlerExceptionResolver#afterPropertiesSet()` 的 `initExceptionHandlerAdviceCache()` 阶段被扫描并放入 `exceptionHandlerAdviceCache` 的，即处理器本身已注册，未生效的原因是异常没走到解析入口。

**原文依据**：第 16 讲·案例 1（小心过滤器异常），原文结论：过滤器内异常无法被统一处理，因为异常处理发生在 `DispatcherServlet#doDispatch()`，此时过滤器已全部执行完毕；修正方式是注入 `HandlerExceptionResolver` 并在 `doFilter` 中手动解析。

**例外/边界**：原文未涉及 `Filter` 中异常处理的其它替代方案（如自定义 `ErrorController`），也未涉及 `@ControllerAdvice` 与 `@ExceptionHandler` 的父子类异常优先级问题。

### 2.2 特殊的 404 异常：自定义 `@ExceptionHandler` 捕获不到 404

**症状**：希望统一记录并返回自定义 404（如 `{"resultCode": 404}`），写了 `@RestControllerAdvice` 的 `MyExceptionHandler`，`@ExceptionHandler(Exception.class)` 或 `@ExceptionHandler(NoHandlerFoundException.class)` 都不触发；访问不存在的 URL（如把 `/regStudent` 换成 `/regStudent1`）仍返回 Spring 默认结构 `{"timestamp":...,"status":404,"error":"Not Found","message":"No message available","path":"/regStudent1"}`。

**错误写法**：

```java
@RestControllerAdvice
public class MyExceptionHandler {
    @ResponseStatus(HttpStatus.NOT_FOUND)
    @ExceptionHandler(Exception.class)
    @ResponseBody
    public String handle404() {
        System.out.println("404");
        return "{\"resultCode\": 404}";
    }
}
```

只改配置、不改 `@ExceptionHandler` 类型（同样无效）：

```properties
# 只加这一行，结果没有任何变化
spring.mvc.throwExceptionIfNoHandlerFound=true
```

**正确写法**：

```properties
spring.resources.add-mappings=false
spring.mvc.throwExceptionIfNoHandlerFound=true
```

```java
@RestControllerAdvice
public class MyExceptionHandler {
    @ResponseStatus(HttpStatus.NOT_FOUND)
    @ExceptionHandler(NoHandlerFoundException.class)
    @ResponseBody
    public String handle404() {
        System.out.println("404");
        return "{\"resultCode\": 404}";
    }
}
```

**规则**：
- MUST 同时设置 `spring.resources.add-mappings=false` 与 `spring.mvc.throwExceptionIfNoHandlerFound=true` 两个配置项，才可能让无匹配处理器的请求抛出 `NoHandlerFoundException` 并被 `@ExceptionHandler` 捕获；只设后者无效。
- MUST NOT 依赖 `@ExceptionHandler(Exception.class)` 兜底 404：默认路径下 404 不会以异常形式进入 `doDispatch()` 的 catch，因此任何 `@ExceptionHandler` 都不会被调用。
- MUST 理解 `spring.resources.add-mappings=false` 的副作用：`WebMvcAutoConfiguration#addResourceHandlers()` 开头判断 `!this.resourceProperties.isAddMappings()` 为真时直接 `return`，从而不再注册 `/webjars/**` 与 `/**` 两个 `ResourceHandler`（`staticPathPattern` 默认 `/**`）；静态资源映射将失效。
- MUST NOT 以为配置 `throw-exception-if-no-handler-found=true` 就必然抛异常：只要存在匹配 `/**` 的 `SimpleUrlHandlerMapping`，`getHandler()` 一定返回非 null，`mappedHandler == null` 永不成立，`noHandlerFound()` 永远不会执行。
- SHOULD 在捕获 404 时把 `@ExceptionHandler` 精确指向 `NoHandlerFoundException`，并配合 `@ResponseStatus(HttpStatus.NOT_FOUND)` 与 `@ResponseBody` 返回自定义 JSON。
- SHOULD 了解 404 的实际产生位置：`DispatcherServlet#noHandlerFound()` 中，仅当 `throwExceptionIfNoHandlerFound` 为 true 时抛 `NoHandlerFoundException`，否则走 `response.sendError(HttpServletResponse.SC_NOT_FOUND)`。
- MUST NOT 把“自定义异常处理器未生效”笼统归因于注册失败；应先确认 `getHandler()` 是否已命中 `ResourceHandler`，即请求是否根本没走到 `noHandlerFound()`。

**原文依据**：第 16 讲·案例 2（特殊的 404 异常），原文结论：`WebMvcAutoConfiguration` 默认注册了处理 `/webjars/**` 与 `/**` 的 `ResourceHandler`，任何路径都能被匹配到 handler，因此不会抛 `NoHandlerFoundException`；需关闭资源映射并开启 `throwExceptionIfNoHandlerFound`，同时把 `@ExceptionHandler` 改为 `NoHandlerFoundException`。

**例外/边界**：原文明确提到“这里的解决方案并不会只有这一种”，其余方案留待读者探索，未展开；原文未涉及 `ErrorController`/`BasicErrorController`/`ErrorAttributes` 与 `server.error.*` 配置，也未涉及 500 的处理路径。

## 三、Web 篇答疑要点

### 3.1 同名请求参数解析出的是集合，`String` 接收时由转换器用 `,` 拼接

**结论**：`@RequestParam("name") String name` 遇到 `?name=xiaoming&name=hanmeimei`，返回的不是字面量 `xiaoming&name=hanmeimei`，而是 `"xiaoming,hanmeimei"`。根源在 Tomcat 的 `org.apache.tomcat.util.http.Parameters#addParameter`：同名参数的值被放进 `ArrayList`（`paramHashValues.get(key)`，为 null 时 `new ArrayList<>(1)` 后 `put`，再 `values.add(value)`），所以解析结果本质是一个集合。最终转成 `String` 由 `ArrayToStringConverter#convert` 完成，它委托给 `helperConverter`（`CollectionToStringConverter`），后者用常量 `private static final String DELIMITER = ","` 作为分隔符把集合拼接为字符串。把接收类型改为 `String[] name` 并返回 `Arrays.toString(name)`，结果就是 `[xiaoming, hanmeimei]`。

**规范要求**：
- MUST NOT 用 `@RequestParam("name") String name` 接收可能重复出现的查询参数后，假设拿到的是第一个值；该场景返回的是所有值以 `,` 拼接的结果。
- MUST 需要逐值处理时把参数声明为数组（`@RequestParam("name") String[] name`），而不是对拼接结果自行 `split(",")`。
- MUST NOT 把拼接结果当作可还原的原始数据回传或写库：`CollectionToStringConverter` 的 `DELIMITER` 固定为 `","`，值本身含 `,` 时无法区分。
- SHOULD 用“请求参数先解析成数组，最终类型由转换器决定”这一模型排查参数异常，先看目标类型的转换器，而不是先怀疑 Controller 签名。

**原文依据**：第 17 讲·第 9 课思考题（URL 解析：`name=xiaoming&name=hanmeimei` 的返回值）。

### 3.2 `addHeader` 设置 Content-Type 是否生效取决于容器实现，不是普适结论

**结论**：案例 3 中“Controller 层随意自定义常用头有时候会失效”只对默认内嵌 Tomcat 成立。把 `spring-boot-starter-web` 中的 `spring-boot-starter-tomcat` 排除、改为引入 `spring-boot-starter-jetty` 后，同样是 `addHeader()`，Content-Type 确实可以设置成期望的样子。原因是 Jetty 的 `org.eclipse.jetty.server.Response#addHeader` 对 `HttpHeader.CONTENT_TYPE` 特判：命中时调用 `setContentType(value)` 并 `return`，`setContentType` 内部把 `HttpHeader.CONTENT_TYPE` 放入 `_fields`；Tomcat 的实现不会把 contentType 写进 Header。

**规范要求**：
- MUST NOT 把“`addHeader()` 设置 Content-Type 无效”当作跨容器普适结论；更换内嵌容器后 MUST 重新验证。
- SHOULD 更换容器（排除 `spring-boot-starter-tomcat`、引入 `spring-boot-starter-jetty`）后回归所有涉及响应头与媒体类型协商的接口。

**原文依据**：第 17 讲·第 10 课思考题（Content-Type 的结论是否普适、改用 Jetty 的验证）。

### 3.3 差异根因：`HttpServletResponse` 在运行时被装配成不同实现类

**结论**：Controller 形参声明的是接口 `javax.servlet.http.HttpServletResponse`，但运行时在 Jetty 下装配为 `org.eclipse.jetty.server.Response`，在 Tomcat 下装配为 `org.apache.catalina.connector.Response`，因此 `addHeader()` 实际执行的是不同实现。容器是通信层，Spring Boot 在其中只是中转，HTTP Servlet Response 来源于最原始通信层提供的对象。

**规范要求**：
- MUST NOT 依据接口类型（`HttpServletResponse`）推断方法行为；行为由运行容器的实现类决定。
- SHOULD 遇到“同一份 Spring 代码行为不一致”时，先确认注入的实现类（容器实现），再读该实现的源码。

**原文依据**：第 17 讲·第 10 课思考题（`Response` 实现类差异与“容器是通信层”的解释）。

### 3.4 Spring Boot 经 `spring-boot-starter-web` 间接引入 Jackson，无需手工加 JSON 依赖

**结论**：直接基于 Spring MVC 时必须手工添加 JSON 依赖才能解析请求 JSON 或编码响应 JSON；基于 Spring Boot 不需要，因为 `spring-boot-starter-web` 会间接把 Jackson 加进依赖树。Jackson 编解码器的添加逻辑与普通 Spring MVC 相同：判断相关类是否存在，存在即注册 `MappingJackson2HttpMessageConverter`。

**规范要求**：
- MUST NOT 在 Spring Boot 项目中为“补齐 JSON 支持”重复手工声明 Jackson 依赖，`spring-boot-starter-web` 已传递引入。
- SHOULD 排查“JSON 不生效”时先确认依赖树中是否存在 Jackson（`ObjectMapper`），而不是先怀疑 `@RequestBody`/`@ResponseBody` 的写法。

**原文依据**：第 17 讲·第 11 课思考题（为什么基于 Spring Boot 就不需要手工添加 JSON 依赖）。

### 3.5 判断类是否存在的两种风格：`ClassUtils.isPresent` 与 `@ConditionalOnClass`

**结论**：框架内有两套写法。反射式：`ClassUtils.isPresent("com.fasterxml.jackson.databind.ObjectMapper", null)`。条件注解式：`JacksonHttpMessageConvertersConfiguration` 的静态内部类 `MappingJackson2HttpMessageConverterConfiguration` 叠加了 `@ConditionalOnClass(ObjectMapper.class)`、`@ConditionalOnBean(ObjectMapper.class)`、`@ConditionalOnProperty(name = HttpMessageConvertersAutoConfiguration.PREFERRED_MAPPER_PROPERTY, havingValue = "jackson", matchIfMissing = true)`，其 `@Bean` 方法 `mappingJackson2HttpMessageConverter(ObjectMapper objectMapper)` 上还有 `@ConditionalOnMissingBean(MappingJackson2HttpMessageConverter.class)`。

**规范要求**：
- SHOULD 判断“可选依赖/可选类是否存在”时沿用这两种既有风格：反射 `ClassUtils.isPresent("全限定类名", null)`，或自动配置里的 `@ConditionalOnClass`。
- MUST 在自定义 `MappingJackson2HttpMessageConverter` Bean 时保留 `@ConditionalOnMissingBean(MappingJackson2HttpMessageConverter.class)` 的退让语义，使自定义 Bean 与默认 Bean 不冲突。
- SHOULD 记住默认消息转换器受 `HttpMessageConvertersAutoConfiguration.PREFERRED_MAPPER_PROPERTY` 控制，`matchIfMissing = true` 表示未配置该属性时也按 `jackson` 处理。

**原文依据**：第 17 讲·第 11 课思考题（两种判断类是否存在的风格）。

### 3.6 `@PathVariable` 上的 `@Range` 校验由 AOP 拦截触发，不在参数解析器里

**结论**：`@RequestMapping(path = "students/{id}", method = RequestMethod.DELETE)` 配 `@PathVariable("id") @Range(min = 1, max = 10000) String id`，负责解析 ID 的是 `PathVariableMethodArgumentResolver`：其 `supportsParameter` 要求参数带 `@PathVariable`（Map 类型时还要求 `StringUtils.hasText(pathVariable.value())`），满足即返回 true。但翻阅该解析器实现找不到任何 Validation 逻辑，与案例 1 的 `RequestResponseBodyMethodProcessor` 完全不同——直接标注在方法参数上的校验是通过 AOP 拦截完成的。

**规范要求**：
- MUST NOT 到 `PathVariableMethodArgumentResolver` 这类参数解析器里寻找方法参数级校验（`@Range` 等）的触发点；该路径由 AOP 拦截触发，与 `@RequestBody` 走 `RequestResponseBodyMethodProcessor` 的校验路径不同。
- MUST 保证参数带有 `@PathVariable` 注解，否则 `supportsParameter` 返回 false、解析器根本不会被选中。
- SHOULD 排查“`@Range` 不生效”时检查 AOP 校验链路是否被切断（例如自行 new 对象、绕过代理调用）。

**原文依据**：第 17 讲·第 12 课思考题（`@PathVariable` + `@Range` 的解析器与校验触发方式，原文仅给出“通过 AOP 拦截来做校验”的提示）。

### 3.7 过滤器一次都不调用 `FilterChain#doFilter()`，Controller 完全不执行

**结论**：只打印日志、从不调用 `chain.doFilter(request, response)` 的 `DemoFilter` 会让请求返回 HTTP 200（`Content-Length: 0`），但 Controller 层压根没有执行——后果远重于“只是跳过后续过滤器”。原因在 `ApplicationFilterChain#internalDoFilter`：`if (pos < n)` 分支执行 `filter.doFilter(request, response, this)` 后直接 `return`；只有最后一个过滤器调用 `doFilter` 使 `pos = n` 时，才会走到 `servlet.service(request, response)`。

**规范要求**：
- MUST 在 `Filter#doFilter` 的每条代码路径上都保证最终恰好调用一次 `FilterChain#doFilter(request, response)`，或自行写出完整响应并明确终止。
- MUST NOT 依据 HTTP 200 判断 Controller 已执行；本场景响应成功但 `servlet.service(request, response)` 未执行。
- MUST NOT 在同一个过滤器中多次调用 `FilterChain#doFilter()`（正文案例 2 结论）；“一次都不调用”与“多次调用”同属必须避免的写法。
- SHOULD 排查“接口没执行但返回 200”时，优先检查过滤器是否漏调 `FilterChain#doFilter`。

**原文依据**：第 17 讲·第 13 课思考题（过滤器一次都不调用 `FilterChain#doFilter()` 的后果）。

### 3.8 Spring Boot 在 Tomcat 启动后回调 `selfInitialize` 注册 `Filter`

**结论**：`SpringApplication.run(Application.class, args)` 会创建 `ServletWebServerApplicationContext`，其 `onRefresh()` 调用 `createWebServer()`；`createWebServer()` 中 `factory.getWebServer(getSelfInitializer())` 启动 Tomcat，传入的 `getSelfInitializer()` 返回回调 `this::selfInitialize`，该回调在 Tomcat 启动后才被调用。`selfInitialize(ServletContext servletContext)` 依次执行 `prepareWebApplicationContext(servletContext)`、`registerApplicationScope(servletContext)`、`WebApplicationContextUtils.registerEnvironmentBeans(getBeanFactory(), servletContext)`，最后遍历 `getServletContextInitializerBeans()` 逐个执行 `beans.onStartup(servletContext)`，`Filter` 等组件就在这一步注册。

**规范要求**：
- MUST 记住 `Filter`/`Servlet` 的注册发生在 Tomcat 启动之后（`selfInitialize` 回调），不得假设 `createWebServer()` 之前容器组件已就绪。
- SHOULD 排查“Filter 未生效或顺序不对”时，按 `onRefresh()` → `createWebServer()` → `selfInitialize()` → `getServletContextInitializerBeans()` → `onStartup(servletContext)` 的链路定位。
- SHOULD 通过 `ServletContextInitializer` 注册容器组件，使其被 `getServletContextInitializerBeans()` 收集，而不是绕过该回调链手工操作容器。

**原文依据**：第 17 讲·第 14 课思考题（Spring 如何在启动时整合 Tomcat 并注册过滤器）。

### 3.9 默认登录页 = `LoginUrlAuthenticationEntryPoint` 的 302 + `DefaultLoginPageGeneratingFilter` 生成的 HTML

**结论**：Spring Boot 启用 Spring Security 后，匿名访问需要授权的 API 会授权失败并 302 跳转；跳转由 `ExceptionTranslationFilter` 调用的 `LoginUrlAuthenticationEntryPoint#commence(HttpServletRequest, HttpServletResponse, AuthenticationException)` 完成，它先 `buildRedirectUrlToLoginPage(request, response, authException)`，再 `redirectStrategy.sendRedirect(request, response, redirectUrl)`。跳转后看到的登录页 HTML 由 `DefaultLoginPageGeneratingFilter#generateLoginPageHtml(request, loginError, logoutSuccess)` 拼接生成（含 `Invalid credentials` 文案与指向 Bootstrap CDN 的 `<link>`）。整个过程基本都由各种 Filter 完成。

**规范要求**：
- MUST NOT 把默认登录页当作静态资源去查找或覆盖；它由 `DefaultLoginPageGeneratingFilter` 动态生成 HTML。
- SHOULD 排查“受保护接口被 302 到登录页”时，直接定位 `LoginUrlAuthenticationEntryPoint#commence` 及其触发者 `ExceptionTranslationFilter`。
- SHOULD 记住匿名访问受保护接口的默认行为是 302 跳转登录页（而非 401/403 JSON），接口返回异常时先确认是否被认证入口点接管。

**原文依据**：第 17 讲·第 15 课思考题（默认登录页是如何产生的）。

### 3.10 `DispatcherServlet` 的九类策略在 `onRefresh` 时初始化，不是第一次请求时

**结论**：资源处理器与异常处理器等策略并非在第一次发送请求时遍历注册，而是在 `WebApplicationContext` 初始化时回调：`FrameworkServlet#onRefresh()` → `DispatcherServlet#onRefresh(ApplicationContext context)` → `initStrategies(context)`。`initStrategies` 依次初始化 `initMultipartResolver`、`initLocaleResolver`、`initThemeResolver`、`initHandlerMappings`、`initHandlerAdapters`、`initHandlerExceptionResolvers`、`initRequestToViewNameTranslator`、`initViewResolvers`、`initFlashMapManager`。

**规范要求**：
- MUST NOT 认为 `HandlerMapping`/`HandlerExceptionResolver` 等策略在第一次请求时才注册；它们随 `WebApplicationContext` 初始化的 `onRefresh` 完成。
- SHOULD 排查“异常处理器/资源处理器未注册”时，先确认启动阶段 `onRefresh` → `initStrategies` 是否执行，而不是从请求链路倒查。
- SHOULD 需要增加策略对象时按 `initStrategies` 注释所述，通过子类覆盖 `initStrategies` 或对应 `initXxx` 方法扩展。

**原文依据**：第 17 讲·第 16 课思考题（资源处理器与异常处理器如何被触发注册）。

## 自查清单

- [ ] 已提供 `PasswordEncoder` Bean，或在每个存储密码上写明 `{id}` 前缀，不存在无前缀明文密码（1.1）
- [ ] 未以“应用启动成功”判断 Spring Security 配置正确（1.1）
- [ ] 未依赖 `DelegatingPasswordEncoder` 的默认兜底通过认证（其 `defaultPasswordEncoderForMatches` 是 `UnmappedIdPasswordEncoder`）（1.1）
- [ ] 经 `SimpleGrantedAuthority`/`UserDetails#getAuthorities()`/`.authorities(...)` 设置角色时已确认 `ROLE_` 前缀，未把 `ADMIN` 与 `ROLE_ADMIN` 视为同一角色（1.2）
- [ ] 未通过关闭鉴权（去掉 `hasRole`、改 `permitAll`）绕过角色前缀问题（1.2）
- [ ] `Filter` 内异常已 `try-catch` 并注入 `@Qualifier("handlerExceptionResolver") HandlerExceptionResolver`，调用 `resolveException(request, response, null, ex)` 后立即 `return`（2.1）
- [ ] 未依赖 `@RestControllerAdvice`/`@ExceptionHandler` 处理 `Filter` 中抛出的异常（2.1）
- [ ] 404 处理同时配置 `spring.resources.add-mappings=false` 与 `spring.mvc.throwExceptionIfNoHandlerFound=true`，且 `@ExceptionHandler` 精确指向 `NoHandlerFoundException`（2.2）
- [ ] 未用 `@ExceptionHandler(Exception.class)` 兜底 404，已知晓关闭资源映射会使静态资源映射失效（2.2）
- [ ] 可能重复的查询参数用 `String[]` 接收，未假设 `@RequestParam String` 只拿到第一个值，也未对 `,` 拼接结果 `split` 还原（3.1）
- [ ] 未把“`addHeader()` 设置 Content-Type 无效”当作跨容器普适结论；更换内嵌容器后已重新验证（3.2）
- [ ] 未依据 `HttpServletResponse` 接口类型推断 `addHeader()` 行为，已确认运行容器的实现类（3.3）
- [ ] 未手工重复引入 Jackson，JSON 不生效时先确认依赖树中的 `ObjectMapper`（3.4）
- [ ] 条件化装配使用 `@ConditionalOnClass`/`@ConditionalOnBean`/`@ConditionalOnMissingBean`，自定义 `MappingJackson2HttpMessageConverter` 时保留默认 Bean 的退让语义（3.5）
- [ ] 未到 `PathVariableMethodArgumentResolver` 中寻找 `@Range` 等参数级校验的触发点，已知其由 AOP 拦截完成（3.6）
- [ ] 参数带 `@PathVariable` 以满足 `supportsParameter` 的匹配条件（3.6）
- [ ] 每个 `Filter#doFilter` 路径都恰好调用一次 `FilterChain#doFilter(request, response)`，既不多次调用也不一次都不调用（3.7）
- [ ] 未以 HTTP 200 判断 Controller 已执行（3.7）
- [ ] 已按 `onRefresh` → `createWebServer` → `selfInitialize` → `getServletContextInitializerBeans` → `onStartup` 理解 `Filter` 注册时机，未假设 Tomcat 启动前组件就绪（3.8）
- [ ] 已知默认登录页由 `DefaultLoginPageGeneratingFilter#generateLoginPageHtml` 生成、302 由 `LoginUrlAuthenticationEntryPoint#commence` 发起（3.9）
- [ ] 未认为 `HandlerMapping`/`HandlerExceptionResolver` 等九类策略在第一次请求时才初始化（3.10）
